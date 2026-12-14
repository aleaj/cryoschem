#!/bin/bash
# CryoSchem.app/Contents/MacOS/CryoSchem: the app's entry point (scripts/package-app.ts puts it there).
# 1. On the very first start (no data folder yet) it asks where the PDF datasheets should go and writes
#    cryoschem.config.json, as the Windows installer and the Linux install.sh do.
# 2. It starts the CryoSchem server (Contents/MacOS/cryoschem-server) in a Terminal window: the window shows the address
#    and the log; closing it stops CryoSchem (same as the console window on Windows).
# Data folder as server/standalone.ts (dataRootFor) picks it: ~/Documents/CryoSchem, or ~/CryoSchem without Documents.
here="$(cd "$(dirname "$0")" && pwd)"
bin="$here/cryoschem-server" # not "cryoschem": macOS file names are case-insensitive

if [ -d "$HOME/Documents" ]; then root="$HOME/Documents/CryoSchem"; else root="$HOME/CryoSchem"; fi
config="$root/cryoschem.config.json"

if [ ! -e "$root" ]; then
  default="$root/datasheets"
  answer="$(osascript <<EOF 2>/dev/null
set msg to "CryoSchem keeps the PDF datasheets and manuals you attach in one folder. It can be on a shared lab drive." & return & return & "Default: $default" & return & return & "You can change it later in the app (Datasheets… button)."
set b to button returned of (display dialog msg with title "CryoSchem: datasheets folder" buttons {"Choose another folder…", "Use default"} default button "Use default" with icon note)
if b is "Use default" then return ""
return POSIX path of (choose folder with prompt "Folder for CryoSchem datasheets:" default location (path to documents folder))
EOF
)"
  mkdir -p "$root"
  if [ -n "$answer" ]; then
    folder="${answer%/}"
    esc="$(printf '%s' "$folder" | sed -e 's/\\/\\\\/g' -e 's/"/\\"/g')"
    printf '{\n  "datasheetsFolder": "%s"\n}\n' "$esc" > "$config"
  fi
fi

# Terminal runs the server; `open` returns at once.
exec open -a Terminal "$bin"
