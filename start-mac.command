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
  exec python3 -c "import http.server as h; H=type('H',(h.SimpleHTTPRequestHandler,),{'send_head':lambda s:s.send_error(403) if s.headers.get('Host','').split(':')[0] not in('localhost','127.0.0.1') else h.SimpleHTTPRequestHandler.send_head(s)}); h.test(H,port=8765,bind='127.0.0.1')"   # same as "python3 -m http.server", but it only answers when asked as localhost (other websites cannot reach this folder)
elif command -v ruby >/dev/null 2>&1; then
  exec ruby -run -e httpd . -p 8765 -b 127.0.0.1
else
  echo "Neither Python nor Ruby was found. Use the GitHub address instead (see README)."; read -r -p "Press Enter to close"
fi
