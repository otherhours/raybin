#!/bin/sh
# @raycast.schemaVersion 1
# @raycast.title Raybin Doctor
# @raycast.mode fullOutput
# @raycast.icon 🩺
# @raycast.packageName Raybin
# @raycast.description Validate Raybin private config and run non-mutating checks across all Script Commands.

set -eu
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"

script_dir=$(cd "$(dirname "$0")" && pwd)
repo_root=$(cd "$script_dir/.." && pwd)
. "$repo_root/lib/env.sh"
config_cli="$repo_root/lib/config.mjs"

if [ "${1:-}" = "--check" ]; then
  command -v node >/dev/null 2>&1 && [ -f "$config_cli" ]
  exit $?
fi

if ! command -v node >/dev/null 2>&1; then
  echo "Node.js is required to validate Raybin configuration." >&2
  exit 1
fi

failed=0
echo "Checking Raybin configuration..."
if node "$config_cli" check; then
  :
else
  failed=1
fi

echo ""
echo "Checking Script Commands..."
for script in "$script_dir"/*.sh; do
  name=$(basename "$script")
  if [ "$name" = "doctor.sh" ]; then
    continue
  fi
  printf "  %-28s " "$name"
  if output=$("$script" --check 2>&1); then
    echo "OK"
  else
    echo "FAIL"
    if [ -n "$output" ]; then
      printf "%s\n" "$output" | sed 's/^/    /'
    fi
    failed=1
  fi
done

if [ "$failed" -ne 0 ]; then
  echo ""
  echo "One or more checks failed." >&2
  exit 1
fi

echo ""
echo "All checks passed."
