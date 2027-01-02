#!/bin/sh
# @raycast.schemaVersion 1
# @raycast.title Cursor Settings
# @raycast.mode compact
# @raycast.icon ⚙️
# @raycast.packageName System
# @raycast.description Check or repair Cursor settings/keybindings symlinks and rules/skills trees.
# @raycast.argument1 { "type": "dropdown", "placeholder": "Mode", "data": [{ "title": "Check", "value": "check" }, { "title": "Repair", "value": "repair" }], "optional": true }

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
if [ "$mode" != "check" ] && [ "$mode" != "repair" ]; then
  echo "Usage: repair-cursor.sh [check|--check|repair]" >&2
  exit 2
fi

if ! command -v node >/dev/null 2>&1 || [ ! -f "$config_cli" ]; then
  echo "Node.js and lib/config.mjs are required." >&2
  exit 1
fi

cursor_src=$(node "$config_cli" get dotfiles.cursorConfigDir --env CURSOR_CONFIG_DIR --expand-home --required)
cursor_user=$(node "$config_cli" get dotfiles.cursorUserDir --env CURSOR_USER_DIR --expand-home --required)
cursor_home=$(node "$config_cli" get dotfiles.cursorHomeDir --env CURSOR_HOME_DIR --expand-home --required)

if [ ! -d "$cursor_src" ]; then
  echo "Cursor config source directory not found: $cursor_src" >&2
  exit 1
fi

ok=true

check_link() {
  live="$1"
  expected="$2"
  label="$3"
  if [ ! -e "$expected" ]; then
    echo "Missing source $label: $expected" >&2
    ok=false
    return
  fi
  if [ -L "$live" ]; then
    target=$(readlink "$live")
    case "$target" in
      /*) resolved="$target" ;;
      *) resolved="$(dirname "$live")/$target" ;;
    esac
    if [ "$resolved" = "$expected" ]; then
      echo "OK $label symlink"
      return
    fi
  fi
  echo "Drift $label symlink: expected -> $expected" >&2
  ok=false
}

check_tree() {
  src="$1"
  dst="$2"
  label="$3"
  if [ ! -d "$src" ]; then
    echo "Skip $label (source absent)"
    return
  fi
  if [ ! -d "$dst" ]; then
    echo "Drift $label directory missing: $dst" >&2
    ok=false
    return
  fi
  if diff -qr "$src" "$dst" >/dev/null 2>&1; then
    echo "OK $label synced"
  else
    echo "Drift $label differs from $src" >&2
    ok=false
  fi
}

if [ "$mode" = "check" ]; then
  check_link "$cursor_user/settings.json" "$cursor_src/settings.json" "settings"
  check_link "$cursor_user/keybindings.json" "$cursor_src/keybindings.json" "keybindings"
  check_tree "$cursor_src/rules" "$cursor_home/rules" "rules"
  check_tree "$cursor_src/skills" "$cursor_home/skills" "skills"
  "$ok"
  exit $?
fi

mkdir -p "$cursor_user" "$cursor_home"
for name in settings.json keybindings.json; do
  if [ ! -f "$cursor_src/$name" ]; then
    echo "Missing source file: $cursor_src/$name" >&2
    exit 1
  fi
  ln -sfn "$cursor_src/$name" "$cursor_user/$name"
done

for tree in rules skills; do
  if [ -d "$cursor_src/$tree" ]; then
    mkdir -p "$cursor_home/$tree"
    rsync -a --delete "$cursor_src/$tree/" "$cursor_home/$tree/"
  fi
done

echo "Cursor settings, keybindings, and available rules/skills repaired."
