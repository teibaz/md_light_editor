#!/usr/bin/env bash
# Surenka MDLite.exe Linux aplinkoje: ./build.sh 1.2.3 [failas] [papildomi -X]
# Reikia: go, binutils-mingw-w64-x86-64. Sąsaja (assets/) renkama atskirai: cd ui && npm ci && npm run build
set -euo pipefail
cd "$(dirname "$0")"
V=${1:?versija, pvz. 1.2.3}; OUT=${2:-MDLite.exe}; X=${3:-}
[[ $V =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || { echo "bloga versija: $V" >&2; exit 1; }
x86_64-w64-mingw32-windres --preprocessor=gcc --preprocessor-arg=-E --preprocessor-arg=-xc-header --preprocessor-arg=-DRC_INVOKED -DVER_NUM="${V//./,},0" -DVER_STR="\\\"$V\\\"" app.rc -O coff -o rsrc_windows_amd64.syso
GOFLAGS= GOOS=windows GOARCH=amd64 CGO_ENABLED=0 go build -mod=vendor -buildvcs=false -trimpath \
  -ldflags "-s -w -H windowsgui -X main.version=$V $X" -o "$OUT" .
