#!/bin/bash
# Double-click me (first time: right-click -> Open). Starts Seed Radio on this computer only.
cd "$(dirname "$0")" || exit 1
URL="http://localhost:8765/"
echo ""
echo "  Seed Radio is running. Open this address in Brave:  $URL"
echo "  Leave this window open while you listen. Close it to stop."
echo ""
( sleep 1; open -a "Brave Browser" "$URL" 2>/dev/null || echo "  (Could not open Brave automatically. Please open the address above in Brave yourself.)" ) &
if command -v python3 >/dev/null 2>&1; then
  exec python3 -m http.server 8765 --bind 127.0.0.1
elif command -v ruby >/dev/null 2>&1; then
  exec ruby -run -e httpd . -p 8765 -b 127.0.0.1
else
  echo "Neither Python nor Ruby was found. Use the GitHub address instead (see README)."; read -r -p "Press Enter to close"
fi
