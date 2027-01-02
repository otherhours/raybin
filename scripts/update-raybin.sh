#!/bin/sh
# @raycast.schemaVersion 1
# @raycast.title Update Raybin
# @raycast.mode fullOutput
# @raycast.icon 🔄
# @raycast.packageName Raybin
# @raycast.description Check for updates or fast-forward the configured Raybin checkout.
# @raycast.argument1 { "type": "dropdown", "placeholder": "Mode", "data": [{ "title": "Check only", "value": "check" }, { "title": "Fast-forward pull", "value": "apply" }], "optional": true }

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

cfg_get() {
  if command -v node >/dev/null 2>&1 && [ -f "$config_cli" ]; then
    node "$config_cli" get "$@" 2>/dev/null || true
  fi
}

raybin_dir=$(cfg_get raybinDir --env RAYBIN_DIR --expand-home)
if [ -z "$raybin_dir" ]; then
  raybin_dir="$repo_root"
fi

if [ ! -d "$raybin_dir/.git" ] && [ ! -f "$raybin_dir/.git" ]; then
  echo "Not a git checkout: $raybin_dir (set raybinDir in config.json or RAYBIN_DIR)." >&2
  exit 1
fi

if ! command -v git >/dev/null 2>&1; then
  echo "git not found." >&2
  exit 1
fi

if [ "$mode" = "check" ]; then
  branch=$(git -C "$raybin_dir" rev-parse --abbrev-ref HEAD)
  head=$(git -C "$raybin_dir" rev-parse --short HEAD)
  dirty=$(git -C "$raybin_dir" status --porcelain)
  echo "checkout=$raybin_dir"
  echo "branch=$branch ($head)"
  if [ -n "$dirty" ]; then
    echo "dirty=yes"
  else
    echo "dirty=no"
  fi
  exit 0
fi

if [ "$mode" != "apply" ]; then
  echo "Usage: update-raybin.sh [check|--check|apply]" >&2
  exit 2
fi

if [ -n "$(git -C "$raybin_dir" status --porcelain)" ]; then
  echo "Working tree has local changes; commit or stash before updating." >&2
  exit 1
fi

git -C "$raybin_dir" fetch --prune origin
git -C "$raybin_dir" pull --ff-only
echo "Raybin updated to $(git -C "$raybin_dir" rev-parse --short HEAD)."
echo "If an extension changed, run 'npm ci && npm run dev' inside that extension folder."
