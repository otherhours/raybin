#!/bin/sh
# @raycast.schemaVersion 1
# @raycast.title Review ChatGPT Export
# @raycast.mode fullOutput
# @raycast.icon 💬
# @raycast.packageName Tools
# @raycast.description Build a local HTML review page from a ChatGPT .zip or conversations.json export.
# @raycast.argument1 { "type": "text", "placeholder": "Export path (optional if configured)", "optional": true }

set -eu
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"

script_dir=$(cd "$(dirname "$0")" && pwd)
repo_root=$(cd "$script_dir/.." && pwd)
. "$repo_root/lib/env.sh"
entry="$repo_root/tools/chatgpt/chatgpt.mjs"

if ! command -v node >/dev/null 2>&1; then
  echo "Node.js is required." >&2
  exit 1
fi

if [ "${1:-}" = "--check" ]; then
  exec node "$entry" --check
fi

if [ -n "${1:-}" ]; then
  exec node "$entry" review "$1"
fi

exec node "$entry" review
