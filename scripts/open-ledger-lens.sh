#!/bin/sh
# @raycast.schemaVersion 1
# @raycast.title Open Ledger Lens
# @raycast.mode silent
# @raycast.icon 📊
# @raycast.packageName Raybin
# @raycast.description Open the offline Ledger Lens financial CSV visualizer in your default browser.

set -eu

script_dir=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
repo_root=$(CDPATH= cd -- "$script_dir/.." && pwd)
html_file="$repo_root/tools/ledger-lens/index.html"

if [ ! -f "$html_file" ]; then
  echo "Ledger Lens visualizer not found at $html_file" >&2
  exit 1
fi

if [ "${1:-}" = "--check" ]; then
  exit 0
fi

exec /usr/bin/open "$html_file"
