#!/bin/sh
# @raycast.schemaVersion 1
# @raycast.title Download Video
# @raycast.mode fullOutput
# @raycast.icon 📺
# @raycast.packageName Media
# @raycast.description Download a YouTube video using configured yt-dlp and destination settings.
# @raycast.argument1 { "type": "text", "placeholder": "URL (leave empty for clipboard)", "optional": true }

set -eu
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"

script_dir=$(cd "$(dirname "$0")" && pwd)
repo_root=$(cd "$script_dir/.." && pwd)
. "$repo_root/lib/env.sh"
cli="$repo_root/tools/youtube-dl/cli.mjs"

if ! command -v node >/dev/null 2>&1; then
  echo "Node.js is required." >&2
  exit 1
fi

if [ "${1:-}" = "--check" ]; then
  exec node "$cli" --check
fi

url=${1:-}
if [ -z "$url" ] && command -v pbpaste >/dev/null 2>&1; then
  url=$(pbpaste)
fi
if [ -z "$url" ]; then
  echo "Provide a YouTube URL or copy one to the clipboard." >&2
  exit 2
fi

exec node "$cli" download "$url"
