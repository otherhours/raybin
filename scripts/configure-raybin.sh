#!/bin/sh
# @raycast.schemaVersion 1
# @raycast.title Configure Raybin
# @raycast.mode compact
# @raycast.icon 🛠️
# @raycast.packageName Raybin
# @raycast.description Start the local Raybin Config web UI in your browser to edit ~/.config/raybin/raycast.

set -eu
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"

script_dir=$(cd "$(dirname "$0")" && pwd)
repo_root=$(cd "$script_dir/.." && pwd)
. "$repo_root/lib/env.sh"
entry="$repo_root/tools/config-ui/server.mjs"

if ! command -v node >/dev/null 2>&1; then
  echo "Node.js 22+ is required." >&2
  exit 1
fi

if [ "${1:-}" = "--check" ]; then
  exec node "$entry" --check
fi

# Start detached so Raycast can close immediately while the browser stays open.
nohup node "$entry" </dev/null >/dev/null 2>&1 &
echo "Raybin Config UI opened in your browser."
