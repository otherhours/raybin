#!/bin/sh
# @raycast.schemaVersion 1
# @raycast.title Upgrade Homebrew Packages
# @raycast.mode compact
# @raycast.icon 🍺
# @raycast.packageName Raybin
# @raycast.description Run brew update and brew upgrade in the background, even after Raycast quits.

set -eu

script_dir=$(cd "$(dirname "$0")" && pwd)
repo_root=$(cd "$script_dir/.." && pwd)
config_cli="$repo_root/lib/config.mjs"

notify() {
  osascript -e 'on run argv' -e 'display notification (item 1 of argv) with title (item 2 of argv)' -e 'end run' "$1" "$2" || :
}

# launchd starts this branch with its own environment and no Raycast pipes.
if [ "${1:-}" = --run ]; then
  brew=$2
  log=$3
  title=${4:-Raybin}
  upgrade_casks=${5:-false}
  run_cleanup=${6:-false}
  export PATH="${brew%/*}:$PATH"
  exec </dev/null >"$log" 2>&1

  result=0
  step=update
  echo "$(date) — brew update"
  "$brew" update || result=$?

  if [ "$result" -eq 0 ]; then
    step=upgrade
    echo "$(date) — brew upgrade"
    "$brew" upgrade || result=$?
  fi

  if [ "$result" -eq 0 ] && [ "$upgrade_casks" = "true" ]; then
    step="upgrade --cask"
    echo "$(date) — brew upgrade --cask"
    "$brew" upgrade --cask || result=$?
  fi

  if [ "$result" -eq 0 ] && [ "$run_cleanup" = "true" ]; then
    step=cleanup
    echo "$(date) — brew cleanup"
    "$brew" cleanup || result=$?
  fi

  if [ "$result" -eq 0 ]; then
    message="Homebrew upgrade complete."
  else
    message="brew $step failed ($result). See $log"
  fi
  echo "$(date) — $message"
  notify "$message" "$title"
  exit "$result"
fi

export PATH="$PATH:/opt/homebrew/bin:/usr/local/bin"
. "$repo_root/lib/env.sh"

cfg_get() {
  if command -v node >/dev/null 2>&1 && [ -f "$config_cli" ]; then
    node "$config_cli" get "$@" 2>/dev/null || true
  fi
}

configured_brew=$(cfg_get homebrew.brewBin --env RAYBIN_BREW_BIN --expand-home)
brew=""
if [ -n "$configured_brew" ]; then
  brew=$(command -v "$configured_brew" 2>/dev/null || true)
  if [ -z "$brew" ] || [ ! -x "$brew" ]; then
    echo "Configured Homebrew binary not found or not executable: $configured_brew" >&2
    exit 1
  fi
elif ! brew=$(command -v brew 2>/dev/null); then
  echo "Homebrew not found. Install Homebrew or set homebrew.brewBin in config.json." >&2
  exit 1
fi

log=$(cfg_get homebrew.logPath --env RAYBIN_BREW_LOG --expand-home)
if [ -z "$log" ]; then
  log="$HOME/Library/Logs/Raybin/homebrew.log"
fi

title=$(cfg_get homebrew.notificationTitle --default "Raybin")
if [ -z "$title" ]; then title="Raybin"; fi

upgrade_casks=$(cfg_get homebrew.upgradeCasks --default "false")
if [ "$upgrade_casks" != "true" ]; then upgrade_casks="false"; fi

run_cleanup=$(cfg_get homebrew.cleanup --default "false")
if [ "$run_cleanup" != "true" ]; then run_cleanup="false"; fi

if [ "${1:-}" = "--check" ]; then
  echo "brew=$brew"
  echo "log=$log"
  echo "upgradeCasks=$upgrade_casks"
  echo "cleanup=$run_cleanup"
  exit 0
fi

umask 077
mkdir -p "${log%/*}"
: >>"$log"

# A one-shot job owns the label until it exits, including on failure.
# Nothing is installed for future logins.
label=com.otherhours.raybin.upgrade-homebrew
domain="gui/$(id -u)"
dir=$(mktemp -d)
plist="$dir/$label.plist"
trap 'rm -f "$plist"; rmdir "$dir"' EXIT
plutil -create xml1 "$plist"
plutil -insert Label -string "$label" "$plist"
plutil -insert RunAtLoad -bool true "$plist"
plutil -insert LaunchOnlyOnce -bool true "$plist"
plutil -insert ProgramArguments -array "$plist"
script="$script_dir/$(basename "$0")"
for arg in /bin/sh "$script" --run "$brew" "$log" "$title" "$upgrade_casks" "$run_cleanup"; do
  plutil -insert ProgramArguments -string "$arg" -append "$plist"
done

if error=$(launchctl bootstrap "$domain" "$plist" 2>&1); then
  echo "Homebrew upgrade started in the background."
elif launchctl print "$domain/$label" >/dev/null 2>&1; then
  echo "Homebrew upgrade already running."
else
  echo "Could not start Homebrew upgrade. $error" >&2
  exit 1
fi
