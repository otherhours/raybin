#!/bin/sh
# @raycast.schemaVersion 1
# @raycast.title Apply App Icons
# @raycast.mode fullOutput
# @raycast.icon 🎨
# @raycast.packageName System
# @raycast.description Preview or reapply custom .icns files configured in apps-icons.map.json.
# @raycast.argument1 { "type": "dropdown", "placeholder": "Mode", "data": [{ "title": "Dry run", "value": "dry-run" }, { "title": "Apply", "value": "apply" }], "optional": true }

set -eu
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"

script_dir=$(cd "$(dirname "$0")" && pwd)
repo_root=$(cd "$script_dir/.." && pwd)
. "$repo_root/lib/env.sh"
config_cli="$repo_root/lib/config.mjs"

mode=${1:-dry-run}
if [ "$mode" = "--check" ]; then
  mode="check"
fi
if [ "$mode" != "check" ] && [ "$mode" != "dry-run" ] && [ "$mode" != "apply" ]; then
  echo "Usage: apply-app-icons.sh [check|--check|dry-run|apply]" >&2
  exit 2
fi

if ! command -v node >/dev/null 2>&1 || [ ! -f "$config_cli" ]; then
  echo "Node.js and lib/config.mjs are required." >&2
  exit 1
fi

exec node "$repo_root/tools/apply-app-icons.mjs" "$mode"
