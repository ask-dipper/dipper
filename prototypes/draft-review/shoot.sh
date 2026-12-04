#!/bin/sh
# Saves each mockup page to shots/ at 1440 wide. Usage: ./shoot.sh [page.html ...]
cd "$(dirname "$0")"; mkdir -p shots
C="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
for f in ${@:-*.html}; do
  timeout 60 "$C" --headless=new --disable-gpu --hide-scrollbars --allow-file-access-from-files --user-data-dir="$(mktemp -d)" \
    --window-size=1440,900 --virtual-time-budget=3000 --screenshot="$PWD/shots/${f%.html}.png" "file://$PWD/$f" >/dev/null 2>&1
done
ls shots
