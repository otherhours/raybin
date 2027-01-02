#!/bin/sh
# @raycast.schemaVersion 1
# @raycast.title Karabiner Drift
# @raycast.mode fullOutput
# @raycast.icon ⌨️
# @raycast.packageName System
# @raycast.description Report uncommitted Karabiner config drift or restore from git HEAD.
# @raycast.argument1 { "type": "dropdown", "placeholder": "Mode", "data": [{ "title": "Check drift", "value": "check" }, { "title": "Restore HEAD (destructive)", "value": "restore" }], "optional": true }

set -eu
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"

script_dir=$(cd "$(dirname "$0")" && pwd)
repo_root=$(cd "$script_dir/.." && pwd)
. "$repo_root/lib/env.sh"
config_cli="$repo_root/lib/config.mjs"

mode=${1:-check}
if [ "$mode" = "--check" ]; then
  mode="check"
fi
if [ "$mode" != "check" ] && [ "$mode" != "restore" ]; then
  echo "Usage: karabiner-drift.sh [check|--check|restore]" >&2
  exit 2
fi

if ! command -v node >/dev/null 2>&1 || [ ! -f "$config_cli" ]; then
  echo "Node.js and lib/config.mjs are required." >&2
  exit 1
fi

config_root=$(node "$config_cli" get dotfiles.configDir --env RAYBIN_CONFIG_ROOT --expand-home --required)
karabiner_dir=$(node "$config_cli" get dotfiles.karabinerConfigDir --env KARABINER_CONFIG_DIR --expand-home --required)

if [ ! -d "$karabiner_dir" ]; then
  echo "Karabiner config directory missing: $karabiner_dir" >&2
  exit 1
fi
if [ ! -d "$config_root/.git" ] && [ ! -f "$config_root/.git" ]; then
  echo "Not a git repository: $config_root (set dotfiles.configDir in config.json)." >&2
  exit 1
fi

case "$karabiner_dir" in
  "$config_root"/*) rel=${karabiner_dir#"$config_root"/} ;;
  *)
    echo "karabinerConfigDir ($karabiner_dir) must reside inside configDir ($config_root)." >&2
    exit 1
    ;;
esac

if [ "$mode" = "restore" ]; then
  git -C "$config_root" checkout -- "$rel"
  echo "Restored $rel from git HEAD in $config_root."
  exit 0
fi

status=$(git -C "$config_root" status --porcelain -- "$rel")
if [ -z "$status" ]; then
  echo "Karabiner config is clean ($rel)."
  exit 0
fi

echo "Uncommitted drift in $rel:"
printf "%s\n" "$status"
git -C "$config_root" diff --stat -- "$rel" || true
if [ "${1:-}" = "--check" ]; then
  exit 0
fi
exit 1
