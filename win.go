//go:build windows

package main

import (
	"os"
	"os/exec"
	"path/filepath"
	"syscall"
	"unsafe"

	"golang.org/x/sys/windows"
	"golang.org/x/sys/windows/registry"
)

const (
	wmDestroy         = 0x0002
	wmMove            = 0x0003
	wmSize            = 0x0005
	wmSetFocus        = 0x0007
	wmClose           = 0x0010
	wmQueryEndSession = 0x0011
	wmEraseBkgnd      = 0x0014
	wmGetMinMaxInfo   = 0x0024
	wmMoving          = 0x0216
	wmDpiChanged      = 0x02E0
	wmApp             = 0x8000

	mbYesNo       = 0x4
	mbYesNoCancel = 0x3
	mbIconError   = 0x10
	mbIconWarning = 0x30
)

var (
	user32   = windows.NewLazySystemDLL("user32.dll")
	gdi32    = windows.NewLazySystemDLL("gdi32.dll")
	comdlg32 = windows.NewLazySystemDLL("comdlg32.dll")
	dwmapi   = windows.NewLazySystemDLL("dwmapi.dll")
	shell32  = windows.NewLazySystemDLL("shell32.dll")
	kernel32 = windows.NewLazySystemDLL("kernel32.dll")

	pDefWindowProc = user32.NewProc("DefWindowProcW")
	pPostMessage   = user32.NewProc("PostMessageW")
)

type rect struct{ L, T, R, B int32 }
type point struct{ X, Y int32 }
type msg struct {
	hwnd    uintptr
	message uint32
	wparam  uintptr
	lparam  uintptr
	time    uint32
	pt      point
}
type wndClassEx struct {
	size, style                        uint32
	proc                               uintptr
	clsExtra, wndExtra                 int32
	instance, icon, cursor, background uintptr
	menuName, className                *uint16
	iconSm                             uintptr
}
type windowPlacement struct {
	length, flags, showCmd uint32
	min, max               point
	normal                 rect
}

func u16(s string) *uint16 {
	p, err := windows.UTF16PtrFromString(s)
	if err != nil {
		p, _ = windows.UTF16PtrFromString("")
	}
	return p
}
// Rodyklės į Windows funkcijas perduodamos tik kaip uintptr(unsafe.Pointer(x)) pačiame Call(...) sąraše:
// tik taip Go garantuoja, kad atmintis nebus perkelta ar atlaisvinta, kol funkcija ja naudojasi.
func post(m uint32)           { pPostMessage.Call(hwnd, uintptr(m), 0, 0) }

func createWindow() uintptr {
	inst, _, _ := kernel32.NewProc("GetModuleHandleW").Call(0)
	icon := findIcon(inst)
	cursor, _, _ := user32.NewProc("LoadCursorW").Call(0, 32512)
	cls := u16("MDLiteWindow")
	wc := wndClassEx{proc: syscall.NewCallback(wndProc), instance: inst, icon: icon, iconSm: icon, cursor: cursor, className: cls}
	wc.size = uint32(unsafe.Sizeof(wc))
	user32.NewProc("RegisterClassExW").Call(uintptr(unsafe.Pointer(&wc)))

	x, y := uintptr(0x80000000), uintptr(0x80000000)
	w, h := st.W, st.H
	r := rect{st.X, st.Y, st.X + st.W, st.Y + st.H}
	mon, _, _ := user32.NewProc("MonitorFromRect").Call(uintptr(unsafe.Pointer(&r)), 0)
	if st.X != -1 && mon != 0 {
		x, y = uintptr(st.X), uintptr(st.Y)
	} else if dpi, _, _ := user32.NewProc("GetDpiForSystem").Call(); dpi > 96 && st.X == -1 {
		w, h = w*int32(dpi)/96, h*int32(dpi)/96
	}
	hw, _, _ := user32.NewProc("CreateWindowExW").Call(0, uintptr(unsafe.Pointer(cls)), uintptr(unsafe.Pointer(u16(appName))), 0x00CF0000|0x02000000,
		x, y, uintptr(w), uintptr(h), 0, 0, inst, 0)
	if hw == 0 {
		messageBox("Nepavyko sukurti lango.", mbIconError)
		os.Exit(1)
	}
	hwnd = hw
	setDark(st.Dark)
	show := uintptr(1)
	if st.Max {
		show = 3
	}
	user32.NewProc("ShowWindow").Call(hw, show)
	user32.NewProc("UpdateWindow").Call(hw)
	return hw
}

// findIcon suranda pirmą ikonų grupę .exe resursuose.
func findIcon(inst uintptr) uintptr {
	load := user32.NewProc("LoadIconW")
	for id := uintptr(1); id < 32; id++ {
		if h, _, _ := load.Call(inst, id); h != 0 {
			return h
		}
	}
	return 0
}

func messageLoop() {
	get, tr, dis := user32.NewProc("GetMessageW"), user32.NewProc("TranslateMessage"), user32.NewProc("DispatchMessageW")
	var m msg
	for {
		r, _, _ := get.Call(uintptr(unsafe.Pointer(&m)), 0, 0, 0)
		if int32(r) <= 0 {
			return
		}
		tr.Call(uintptr(unsafe.Pointer(&m)))
		dis.Call(uintptr(unsafe.Pointer(&m)))
	}
}

func wndProc(h uintptr, m uint32, w, l uintptr) uintptr {
	switch m {
	case wmQueue:
		drain()
		return 0
	case wmDone:
		(<-done)()
		return 0
	case wmChange:
		fileChanged()
		return 0
	case wmSize:
		if web != nil && loaded && w != 1 {
			web.Resize()
		}
		return 0
	case wmMove, wmMoving:
		if web != nil && loaded {
			web.NotifyParentWindowPositionChanged()
		}
	case wmSetFocus:
		if web != nil && loaded {
			web.Focus()
		}
		return 0
	case wmEraseBkgnd:
		var r rect
		user32.NewProc("GetClientRect").Call(h, uintptr(unsafe.Pointer(&r)))
		b, _, _ := gdi32.NewProc("CreateSolidBrush").Call(bgColor())
		user32.NewProc("FillRect").Call(w, uintptr(unsafe.Pointer(&r)), b)
		gdi32.NewProc("DeleteObject").Call(b)
		return 1
	case wmGetMinMaxInfo:
		(*[5]point)(unsafe.Pointer(l))[3] = point{420, 300}
		return 0
	case wmDpiChanged:
		r := (*rect)(unsafe.Pointer(l))
		user32.NewProc("SetWindowPos").Call(h, 0, uintptr(r.L), uintptr(r.T), uintptr(r.R-r.L), uintptr(r.B-r.T), 0x14)
		return 0
	case wmQueryEndSession:
		if dirty {
			web.Eval("__close()")
			return 0
		}
		return 1
	case wmClose:
		if dirty {
			web.Eval("__close()")
			return 0
		}
		closing = true
		saveState()
		user32.NewProc("DestroyWindow").Call(h)
		return 0
	case wmDestroy:
		user32.NewProc("PostQuitMessage").Call(0)
		return 0
	}
	r, _, _ := pDefWindowProc.Call(h, uintptr(m), w, l)
	return r
}

func bgColor() uintptr { // COLORREF 0x00BBGGRR
	if st.Dark {
		return 0x1F1B1A
	}
	return 0xFFFFFF
}

func setDark(on bool) {
	v := int32(0)
	if on {
		v = 1
	}
	dwmapi.NewProc("DwmSetWindowAttribute").Call(hwnd, 20, uintptr(unsafe.Pointer(&v)), 4)
	if web != nil && web.GetController() != nil {
		c := bgColor()
		web.SetBackgroundColour(uint8(c), uint8(c>>8), uint8(c>>16), 255)
	}
}

func setTitle(s string) { user32.NewProc("SetWindowTextW").Call(hwnd, uintptr(unsafe.Pointer(u16(s)))) }

func messageBox(text string, flags uintptr) int {
	r, _, _ := user32.NewProc("MessageBoxW").Call(hwnd, uintptr(unsafe.Pointer(u16(text))), uintptr(unsafe.Pointer(u16(appName))), flags)
	return int(r) // 6 taip, 7 ne, 2 atšaukti
}

func readPlacement() {
	var p windowPlacement
	p.length = uint32(unsafe.Sizeof(p))
	if r, _, _ := user32.NewProc("GetWindowPlacement").Call(hwnd, uintptr(unsafe.Pointer(&p))); r != 0 {
		st.Max = p.showCmd == 3
		st.X, st.Y, st.W, st.H = p.normal.L, p.normal.T, p.normal.R-p.normal.L, p.normal.B-p.normal.T
	}
}

func systemDark() bool {
	k, err := registry.OpenKey(registry.CURRENT_USER, `Software\Microsoft\Windows\CurrentVersion\Themes\Personalize`, registry.QUERY_VALUE)
	if err != nil {
		return false
	}
	defer k.Close()
	v, _, err := k.GetIntegerValue("AppsUseLightTheme")
	return err == nil && v == 0
}

type openFileName struct {
	size                     uint32
	owner, instance          uintptr
	filter, customFilter     *uint16
	maxCustFilter, filterIdx uint32
	file                     *uint16
	maxFile                  uint32
	fileTitle                *uint16
	maxFileTitle             uint32
	initialDir, title        *uint16
	flags                    uint32
	fileOffset, fileExt      uint16
	defExt                   *uint16
	custData, hook           uintptr
	template                 *uint16
	reserved1                uintptr
	reserved2, flagsEx       uint32
}

func fileDialog(saving bool, def string) string {
	buf := make([]uint16, 32768)
	if def != "" {
		copy(buf[:len(buf)-1], windows.StringToUTF16(filepath.Base(def)))
	}
	var filter []uint16
	for _, s := range []string{"Markdown (*.md;*.markdown;*.mdown;*.mkd;*.mdx)", "*.md;*.markdown;*.mdown;*.mkd;*.mdx", "Tekstas (*.txt)", "*.txt", "Visi failai (*.*)", "*.*"} {
		filter = append(filter, windows.StringToUTF16(s)...)
	}
	filter = append(filter, 0)
	o := openFileName{owner: hwnd, filter: &filter[0], filterIdx: 1, file: &buf[0], maxFile: uint32(len(buf)), defExt: u16("md")}
	o.size = uint32(unsafe.Sizeof(o))
	if def != "" {
		o.initialDir = u16(filepath.Dir(def))
	}
	o.flags = 0x00080000 | 0x00000008 | 0x00000004 // EXPLORER | NOCHANGEDIR | HIDEREADONLY
	name := "GetOpenFileNameW"
	if saving {
		name = "GetSaveFileNameW"
		o.flags |= 0x2 | 0x800 // OVERWRITEPROMPT | PATHMUSTEXIST
	} else {
		o.flags |= 0x1000 | 0x800
	}
	r, _, _ := comdlg32.NewProc(name).Call(uintptr(unsafe.Pointer(&o)))
	if r == 0 {
		return ""
	}
	return windows.UTF16ToString(buf)
}

func shellOpen(target string) {
	shell32.NewProc("ShellExecuteW").Call(hwnd, uintptr(unsafe.Pointer(u16("open"))), uintptr(unsafe.Pointer(u16(target))), 0, 0, 1)
}

func reveal(p string) {
	c := exec.Command("explorer.exe")
	c.SysProcAttr = &syscall.SysProcAttr{CmdLine: `explorer.exe /select,"` + p + `"`}
	if c.Start() == nil {
		c.Process.Release()
	}
}

var mdExts = []string{".md", ".markdown", ".mdown", ".mkd"}

// associate prideda (arba pašalina) MDLite prie „Atidaryti naudojant“ tik šiam vartotojui.
func associate(on bool) error {
	const classes = `Software\Classes\`
	const progID = "MDLite.Markdown"
	const caps = `Software\MDLite\Capabilities`
	if on {
		exe, err := os.Executable()
		if err != nil {
			return err
		}
		set := func(path, name, val string) {
			if err != nil {
				return
			}
			var k registry.Key
			if k, _, err = registry.CreateKey(registry.CURRENT_USER, path, registry.SET_VALUE); err == nil {
				err = k.SetStringValue(name, val)
				k.Close()
			}
		}
		set(classes+progID, "", "Markdown dokumentas")
		set(classes+progID+`\DefaultIcon`, "", `"`+exe+`",0`)
		set(classes+progID+`\shell\open\command`, "", `"`+exe+`" "%1"`)
		set(caps, "ApplicationName", appName)
		set(caps, "ApplicationDescription", "Markdown skaitytuvas ir redaktorius")
		for _, e := range mdExts {
			set(classes+e+`\OpenWithProgids`, progID, "")
			set(caps+`\FileAssociations`, e, progID)
		}
		set(`Software\RegisteredApplications`, appName, caps)
		if err != nil {
			return err
		}
	} else {
		for _, p := range []string{classes + progID + `\shell\open\command`, classes + progID + `\shell\open`, classes + progID + `\shell`,
			classes + progID + `\DefaultIcon`, classes + progID, caps + `\FileAssociations`, caps, `Software\MDLite`} {
			registry.DeleteKey(registry.CURRENT_USER, p)
		}
		del := func(path, name string) {
			if k, err := registry.OpenKey(registry.CURRENT_USER, path, registry.SET_VALUE); err == nil {
				k.DeleteValue(name)
				k.Close()
			}
		}
		for _, e := range mdExts {
			del(classes+e+`\OpenWithProgids`, progID)
		}
		del(`Software\RegisteredApplications`, appName)
	}
	shell32.NewProc("SHChangeNotify").Call(0x08000000, 0, 0, 0)
	if on {
		shellOpen("ms-settings:defaultapps?registeredAppUser=" + appName)
	}
	return nil
}
