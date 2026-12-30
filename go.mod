module mdlite

go 1.27.5

require (
	github.com/wailsapp/go-webview2 v1.0.23
	golang.org/x/sys v0.27.0
)

replace golang.org/x/sys => github.com/golang/sys v0.27.0

replace github.com/wailsapp/go-webview2 => ./third_party/go-webview2
