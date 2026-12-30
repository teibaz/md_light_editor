//go:build windows

package main

import (
	"bytes"
	"encoding/binary"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"unicode/utf16"
	"unicode/utf8"

	"golang.org/x/sys/windows"
)

func itoa(i int) string { return strconv.Itoa(i) }

func read(p string) (document, error) {
	b, err := os.ReadFile(p)
	if err != nil {
		return document{}, err
	}
	t, enc := decode(b)
	eol := "\n"
	if n := strings.Count(t, "\r\n"); n > 0 && n*2 >= strings.Count(t, "\n") {
		eol = "\r\n"
	}
	t = strings.ReplaceAll(strings.ReplaceAll(t, "\r\n", "\n"), "\r", "\n")
	return document{Path: p, Name: filepath.Base(p), Text: t, EOL: eol, Enc: enc}, nil
}

func decode(b []byte) (string, string) {
	switch {
	case bytes.HasPrefix(b, []byte{0xEF, 0xBB, 0xBF}):
		return string(b[3:]), "UTF-8 BOM"
	case bytes.HasPrefix(b, []byte{0xFF, 0xFE}):
		return fromUTF16(b[2:], binary.LittleEndian), "UTF-16 LE"
	case bytes.HasPrefix(b, []byte{0xFE, 0xFF}):
		return fromUTF16(b[2:], binary.BigEndian), "UTF-16 BE"
	case utf8.Valid(b):
		return string(b), "UTF-8"
	}
	// Sena koduotė (lietuviškame Windows – 1257).
	if n, err := windows.MultiByteToWideChar(0, 0, &b[0], int32(len(b)), nil, 0); err == nil && n > 0 {
		w := make([]uint16, n)
		if _, err := windows.MultiByteToWideChar(0, 0, &b[0], int32(len(b)), &w[0], n); err == nil {
			return string(utf16.Decode(w)), "ANSI"
		}
	}
	return strings.ToValidUTF8(string(b), "\uFFFD"), "ANSI"
}

func fromUTF16(b []byte, o binary.ByteOrder) string {
	w := make([]uint16, len(b)/2)
	for i := range w {
		w[i] = o.Uint16(b[i*2:])
	}
	return string(utf16.Decode(w))
}

func encode(t, eol, enc string) []byte {
	if eol == "\r\n" {
		t = strings.ReplaceAll(t, "\n", "\r\n")
	}
	var o binary.ByteOrder
	switch enc {
	case "UTF-8 BOM":
		return append([]byte{0xEF, 0xBB, 0xBF}, t...)
	case "UTF-16 LE":
		o = binary.LittleEndian
	case "UTF-16 BE":
		o = binary.BigEndian
	default:
		return []byte(t)
	}
	w := utf16.Encode([]rune("\uFEFF" + t))
	b := make([]byte, len(w)*2)
	for i, c := range w {
		o.PutUint16(b[i*2:], c)
	}
	return b
}
