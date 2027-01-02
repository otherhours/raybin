#!/bin/sh
# @raycast.schemaVersion 1
# @raycast.title Music Tools
# @raycast.mode fullOutput
# @raycast.icon 🎵
# @raycast.packageName Media
# @raycast.description Run Raybin Music discovery, ingest, or hidden-tracks commands using private config.
# @raycast.argument1 { "type": "dropdown", "placeholder": "Action", "data": [{ "title": "Discover (dry-run)", "value": "discover" }, { "title": "Last.fm Ingest", "value": "ingest" }, { "title": "Similar Tracks (dry-run)", "value": "similar" }, { "title": "Hidden Tracks", "value": "hidden" }], "optional": true }

set -eu
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"

script_dir=$(cd "$(dirname "$0")" && pwd)
repo_root=$(cd "$script_dir/.." && pwd)
. "$repo_root/lib/env.sh"
cli="$repo_root/tools/music/cli.mjs"

if ! command -v node >/dev/null 2>&1; then
  echo "Node.js is required." >&2
  exit 1
fi

if [ "${1:-}" = "--check" ]; then
  exec node "$cli" --check
fi

action=${1:-discover}
case "$action" in
  discover) exec node "$cli" discover --dry-run ;;
  ingest) exec node "$cli" ingest ;;
  similar) exec node "$cli" similar ;;
  hidden) exec node "$cli" hidden list ;;
  *)
    echo "Usage: music.sh [--check|discover|ingest|similar|hidden]" >&2
    exit 2
    ;;
esac
