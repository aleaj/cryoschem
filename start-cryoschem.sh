#!/usr/bin/env bash
# Start CryoSchem (Linux; also used by start-cryoschem.command on macOS).
# Checks Node.js, installs dependencies when needed, then runs `npm run serve` (opens the browser).
cd "$(dirname "$0")" || exit 1

pause_on_error() { echo; read -r -p "Press Enter to close this window…" _; exit 1; }

if ! command -v node >/dev/null 2>&1 || ! command -v npm >/dev/null 2>&1; then
  echo "Node.js is not installed (or not on the PATH)."
  echo "Install the current LTS version from https://nodejs.org/ and run this file again."
  pause_on_error
fi
node scripts/check-node.mjs || pause_on_error
node scripts/banner.mjs

if [ ! -f node_modules/.package-lock.json ] || [ package-lock.json -nt node_modules/.package-lock.json ]; then
  echo "Installing dependencies (first start or package-lock.json changed)…"
  npm install || { echo "npm install failed."; pause_on_error; }
fi

echo "Starting CryoSchem…"
npm run serve
echo
echo "CryoSchem has stopped."
read -r -p "Press Enter to close this window…" _
