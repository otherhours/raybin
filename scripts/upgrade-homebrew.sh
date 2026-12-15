#!/bin/sh
# @raycast.schemaVersion 1
# @raycast.title Upgrade Homebrew Packages
# @raycast.mode compact
# @raycast.icon 🍺
# @raycast.packageName Raybin
# @raycast.description Run brew update and brew upgrade in the background, even after Raycast quits.

set -eu

# launchd starts this branch with its own environment and no Raycast pipes.
if [ "${1:-}" = --run ]; then
  brew=$2
  log=$3
  export PATH="${brew%/*}:$PATH"
  exec </dev/null >"$log" 2>&1

  result=0
  for step in update upgrade; do
    echo "$(date) — brew $step"
    "$brew" "$step" || { result=$?; break; }
  done

  if [ "$result" -eq 0 ]; then
    message="Homebrew upgrade complete."
  else
    message="brew $step failed ($result). See ~/Library/Logs/Raybin/homebrew.log"
  fi
  echo "$(date) — $message"
  osascript -e "display notification \"$message\" with title \"Raybin\"" || :
  exit "$result"
fi

export PATH="$PATH:/opt/homebrew/bin:/usr/local/bin"
if ! brew=$(command -v brew); then
  echo "Homebrew not found. Install Homebrew first." >&2
  exit 1
fi

umask 077
log="$HOME/Library/Logs/Raybin/homebrew.log"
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
script="$(cd "$(dirname "$0")" && pwd)/$(basename "$0")"
for arg in /bin/sh "$script" --run "$brew" "$log"; do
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
