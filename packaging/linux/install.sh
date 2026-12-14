#!/bin/sh
# CryoSchem installer for Linux (in the release archive next to the `cryoschem` executable).
#   ./install.sh          asks: install folder, applications-menu entry, desktop shortcut, datasheets folder
#   ./install.sh --yes    the defaults, no questions
# Installs for the current user only (no root): the program in ~/.local/share/cryoschem (or the folder you choose),
# a `cryoschem` command in ~/.local/bin, and writes <install folder>/uninstall.sh. Your data folder and datasheets are
# never touched by uninstall.sh.
set -eu

here="$(cd "$(dirname "$0")" && pwd)"
yes=0
case "${1:-}" in --yes|-y) yes=1 ;; esac
if [ ! -t 0 ]; then yes=1; fi # no terminal to ask in: defaults

ask() { # ask "question" default → answer on stdout
  if [ "$yes" = 1 ]; then printf '%s\n' "$2"; return; fi
  printf '%s [%s]: ' "$1" "$2" >&2
  read -r a || a=""
  printf '%s\n' "${a:-$2}"
}
yesno() { # yesno "question" Y|N → exit status 0 for yes
  a="$(ask "$1 (y/n)" "$2")"
  case "$a" in [Yy]*) return 0 ;; *) return 1 ;; esac
}
expand() { case "$1" in "~") printf '%s\n' "$HOME" ;; "~/"*) printf '%s/%s\n' "$HOME" "${1#\~/}" ;; *) printf '%s\n' "$1" ;; esac; }

[ -f "$here/cryoschem" ] || { echo "cryoschem executable not found next to install.sh" >&2; exit 1; }
echo "CryoSchem installer"
echo

dir="$(expand "$(ask "Install folder" "$HOME/.local/share/cryoschem")")"
case "$dir" in /*) ;; *) dir="$PWD/$dir" ;; esac

menu=0; desk=0
if yesno "Add CryoSchem to the applications menu?" Y; then menu=1; fi
deskdir="$(xdg-user-dir DESKTOP 2>/dev/null || true)"; [ -n "$deskdir" ] || deskdir="$HOME/Desktop"
if [ -d "$deskdir" ] && yesno "Add a desktop shortcut?" Y; then desk=1; fi

# Data folder as server/standalone.ts (dataRootFor) picks it.
if [ -d "$dir/datasheets" ] || [ -f "$dir/cryoschem.config.json" ]; then root="$dir"
elif [ -d "$HOME/Documents" ]; then root="$HOME/Documents/CryoSchem"
else root="$HOME/CryoSchem"; fi
config="$root/cryoschem.config.json"
current="$root/datasheets"
if [ -f "$config" ]; then
  v="$(sed -n 's/.*"datasheetsFolder"[[:space:]]*:[[:space:]]*"\(.*\)".*/\1/p' "$config" | head -n 1 | sed -e 's/\\"/"/g' -e 's/\\\\/\\/g')"
  [ -n "$v" ] && current="$v"
fi
echo
echo "CryoSchem keeps the PDF datasheets and manuals you attach in one folder (it can be on a shared lab drive;"
echo "you can change it later in the app: Datasheets… button)."
ds="$(expand "$(ask "Datasheets folder" "$current")")"
case "$ds" in /*) ;; *) echo "Not an absolute path: $ds" >&2; exit 1 ;; esac
ds="${ds%/}"

echo
mkdir -p "$dir" "$HOME/.local/bin"
cp "$here/cryoschem" "$dir/cryoschem"; chmod 755 "$dir/cryoschem"
for f in cryoschem.png LICENSE.txt THIRD-PARTY-NOTICES.md; do [ -f "$here/$f" ] && cp "$here/$f" "$dir/"; done
ln -sf "$dir/cryoschem" "$HOME/.local/bin/cryoschem"
echo "Installed $dir/cryoschem (command: cryoschem)"

mkdir -p "$root" "$ds" || echo "Could not create $ds; choose another folder in the app (Datasheets…)." >&2
if [ -f "$config" ] || [ "$ds" != "$root/datasheets" ]; then
  esc="$(printf '%s' "$ds" | sed -e 's/\\/\\\\/g' -e 's/"/\\"/g')"
  printf '{\n  "datasheetsFolder": "%s"\n}\n' "$esc" > "$config"
  echo "Datasheets folder: $ds (saved in $config)"
else
  echo "Datasheets folder: $ds"
fi

# Terminal=true: the terminal window shows the address and log; closing it stops CryoSchem.
entry="[Desktop Entry]
Type=Application
Name=CryoSchem
Comment=Dilution-refrigerator wiring diagrams
Exec=\"$dir/cryoschem\"
Icon=$dir/cryoschem.png
Terminal=true
Categories=Science;Engineering;Electronics;
"
apps="$HOME/.local/share/applications"
if [ "$menu" = 1 ]; then
  mkdir -p "$apps"; printf '%s' "$entry" > "$apps/cryoschem.desktop"
  command -v update-desktop-database >/dev/null 2>&1 && update-desktop-database "$apps" >/dev/null 2>&1 || true
  echo "Added to the applications menu"
fi
if [ "$desk" = 1 ]; then
  printf '%s' "$entry" > "$deskdir/cryoschem.desktop"; chmod 755 "$deskdir/cryoschem.desktop"
  # GNOME only starts desktop launchers marked as trusted.
  command -v gio >/dev/null 2>&1 && gio set "$deskdir/cryoschem.desktop" metadata::trusted true 2>/dev/null || true
  echo "Added a desktop shortcut"
fi

cat > "$dir/uninstall.sh" <<EOF
#!/bin/sh
# Removes the CryoSchem program, command and shortcuts. Keeps $root and your datasheets.
rm -f "$HOME/.local/bin/cryoschem" "$apps/cryoschem.desktop" "$deskdir/cryoschem.desktop"
rm -f "$dir/cryoschem" "$dir/cryoschem.png" "$dir/LICENSE.txt" "$dir/THIRD-PARTY-NOTICES.md" "$dir/uninstall.sh"
rmdir "$dir" 2>/dev/null || true
echo "CryoSchem removed. Your data stays in $root."
EOF
chmod 755 "$dir/uninstall.sh"
echo "To remove it later: $dir/uninstall.sh"
case ":$PATH:" in *":$HOME/.local/bin:"*) ;; *) echo "Note: ~/.local/bin is not on your PATH; start it from the menu or with $dir/cryoschem" ;; esac
