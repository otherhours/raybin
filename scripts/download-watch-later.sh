#!/bin/sh
# @raycast.schemaVersion 1
# @raycast.title Download Watch Later
# @raycast.mode fullOutput
# @raycast.icon 📺
# @raycast.packageName Media
# @raycast.description Download new items from the configured YouTube Watch Later playlist.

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

exec node "$cli" watch-later
