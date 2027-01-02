#!/bin/sh
# @raycast.schemaVersion 1
# @raycast.title Desktop Cleanup
# @raycast.mode compact
# @raycast.icon 🧹
# @raycast.packageName Tools
# @raycast.description Launch the local Desktop Cleanup image review tool.
# @raycast.argument1 { "type": "text", "placeholder": "Folder (optional)", "optional": true }

set -eu
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"

script_dir=$(cd "$(dirname "$0")" && pwd)
repo_root=$(cd "$script_dir/.." && pwd)
. "$repo_root/lib/env.sh"
entry="$repo_root/tools/cleanup/cleanup.mjs"

if ! command -v node >/dev/null 2>&1; then
  echo "Node.js is required." >&2
  exit 1
fi

if [ "${1:-}" = "--check" ]; then
  exec node "$entry" --check
fi

if [ ! -d "$repo_root/tools/cleanup/node_modules/@modelcontextprotocol/sdk" ]; then
  echo "Run 'npm ci' in tools/cleanup first." >&2
  exit 1
fi

if [ -n "${1:-}" ]; then
  exec node "$entry" --background --folder "$1"
fi

exec node "$entry" --background
