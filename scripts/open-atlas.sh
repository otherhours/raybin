#!/bin/sh
# @raycast.schemaVersion 1
# @raycast.title Open Atlas
# @raycast.mode compact
# @raycast.icon 🗺️
# @raycast.packageName Raytchet
# @raycast.description Open hosted Atlas or launch the local dashboard.

set -eu
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"
# The profile check uses the same destination resolution as the launcher.
check=false
if [ "${1:-}" = "--check" ]; then check=true; fi
config="${XDG_CONFIG_HOME:-$HOME/.config}/otherhours/atlas-url"
url=${ATLAS_URL:-}
if [ -z "$url" ] && [ -f "$config" ]; then url=$(cat "$config"); fi
if [ -n "$url" ]; then
  case "$url" in
    https://?*) if "$check"; then exit 0; fi; exec /usr/bin/open "$url" ;;
    *) echo "Atlas URL must start with https://" >&2; exit 1 ;;
  esac
fi
launcher=${ATLAS_LAUNCHER:-}
if [ -n "$launcher" ]; then
  if "$check"; then
    resolved=$(command -v "$launcher") && [ -f "$resolved" ] && [ -x "$resolved" ] && exit 0
    echo "ATLAS_LAUNCHER must resolve to an executable file." >&2
    exit 1
  fi
  exec "$launcher"
fi
for launcher in "$HOME/.local/bin/atlas" "$HOME/repos/infra/bin/atlas"; do
  if [ -f "$launcher" ] && [ -x "$launcher" ]; then
    if "$check"; then exit 0; fi
    exec "$launcher"
  fi
done
# Older Wick installations still carry the local Atlas launcher.
legacy="$HOME/repos/wick/tools/data/data.mjs"
if [ -f "$legacy" ]; then
  if "$check"; then command -v node >/dev/null; exit; fi
  exec node "$legacy" --background
fi
echo "Set an Atlas URL in $config, or install the bin/atlas launcher." >&2
exit 1
