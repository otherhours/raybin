#!/bin/sh
# @raycast.schemaVersion 1
# @raycast.title Scan Secrets
# @raycast.mode fullOutput
# @raycast.icon 🔑
# @raycast.packageName Security
# @raycast.description Scan a configured preset or custom folder for hard-coded secrets (redacted output).
# @raycast.argument1 { "type": "dropdown", "placeholder": "Preset", "data": [{ "title": "Repos", "value": "repos" }, { "title": "Dotfiles", "value": "dotfiles" }, { "title": "Downloads", "value": "downloads" }, { "title": "Custom path", "value": "custom" }], "optional": true }
# @raycast.argument2 { "type": "text", "placeholder": "Custom path (when Preset = Custom)", "optional": true }

set -eu
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"

script_dir=$(cd "$(dirname "$0")" && pwd)
repo_root=$(cd "$script_dir/.." && pwd)
. "$repo_root/lib/env.sh"
scanner="$repo_root/tools/scanner/cli.mjs"

if ! command -v node >/dev/null 2>&1; then
  echo "Node.js is required to run scan-secrets." >&2
  exit 1
fi

if [ "${1:-}" = "--check" ]; then
  exec node "$scanner" --check
fi

preset=${1:-}
custom=${2:-}
if [ "$preset" = "custom" ]; then
  if [ -z "$custom" ]; then
    echo "Provide a custom path in argument 2 when Preset is 'custom'." >&2
    exit 2
  fi
  exec node "$scanner" "$custom"
fi

if [ -n "$custom" ]; then
  exec node "$scanner" "$custom"
fi

if [ -n "$preset" ]; then
  exec node "$scanner" "$preset"
fi

exec node "$scanner"
