#!/bin/sh
# @raycast.schemaVersion 1
# @raycast.title Open Atlas
# @raycast.mode compact
# @raycast.icon 🗺️
# @raycast.packageName Raybin
# @raycast.description Open hosted Atlas or launch the local dashboard.

set -eu
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"

script_dir=$(cd "$(dirname "$0")" && pwd)
repo_root=$(cd "$script_dir/.." && pwd)
. "$repo_root/lib/env.sh"
config_cli="$repo_root/lib/config.mjs"
config_dir=${RAYBIN_CONFIG_DIR:-"${XDG_CONFIG_HOME:-$HOME/.config}/raybin/raycast"}

check=false
if [ "${1:-}" = "--check" ]; then check=true; fi

cfg_get() {
  if command -v node >/dev/null 2>&1 && [ -f "$config_cli" ]; then
    node "$config_cli" get "$@" 2>/dev/null || true
  fi
}

url=${ATLAS_URL:-}
if [ -z "$url" ]; then
  url=$(cfg_get atlas.url)
fi
if [ -z "$url" ] && [ -f "$config_dir/atlas-url" ]; then
  url=$(cat "$config_dir/atlas-url")
fi
if [ -n "$url" ]; then
  case "$url" in
    https://?*)
      if "$check"; then exit 0; fi
      exec /usr/bin/open "$url"
      ;;
    *)
      echo "Atlas URL must start with https://" >&2
      exit 1
      ;;
  esac
fi

launcher=${ATLAS_LAUNCHER:-}
if [ -z "$launcher" ]; then
  launcher=$(cfg_get atlas.launcher --expand-home)
fi
if [ -n "$launcher" ]; then
  if "$check"; then
    resolved=$(command -v "$launcher" 2>/dev/null) && [ -f "$resolved" ] && [ -x "$resolved" ] && exit 0
    echo "atlas.launcher / ATLAS_LAUNCHER must resolve to an executable file." >&2
    exit 1
  fi
  exec "$launcher"
fi

default_launcher="$HOME/.local/bin/atlas"
if [ -f "$default_launcher" ] && [ -x "$default_launcher" ]; then
  if "$check"; then exit 0; fi
  exec "$default_launcher"
fi

echo "Set atlas.url or atlas.launcher in $config_dir/config.json (or $config_dir/atlas-url), or install ~/.local/bin/atlas." >&2
exit 1
