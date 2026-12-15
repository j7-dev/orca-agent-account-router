#!/bin/sh
# Re-render the store images from the HTML sources (needs Google Chrome).
set -e
cd "$(dirname "$0")"
out=../../assets
chrome() { google-chrome --headless=new --disable-gpu --hide-scrollbars --force-device-scale-factor=1 "$@" 2>/dev/null; }
chrome --default-background-color=00000000 --window-size=512,512 --screenshot="$out/icon.png" "file://$PWD/icon.html"
chrome --window-size=1600,1000 --screenshot="$out/cover.png" "file://$PWD/cover.html"
chrome --window-size=1600,1000 --screenshot="$out/screenshot-panel.png" "file://$PWD/screenshot-panel.html"
