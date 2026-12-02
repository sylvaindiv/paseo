#!/bin/sh
set -eu
cd "$(dirname "$0")"
if [ -n "${PASEO_HOME:-}" ] && [ "$PASEO_HOME" != "$HOME/.paseo" ]; then
    runtime="$PASEO_HOME/project-bubbles"
else
    runtime="$HOME/Library/Application Support/Paseo Project Bubbles"
fi
mkdir -p -m 700 "$runtime"
binary="$(mktemp "$runtime/project-bubbles.XXXXXX")"
trap 'rm -f "$binary"' EXIT
swiftc -O -target "$(uname -m)-apple-macos13.0" Model.swift Bubbles.swift main.swift -o "$binary"
mv -f "$binary" "$runtime/project-bubbles"
