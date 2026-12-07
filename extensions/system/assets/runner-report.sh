#!/bin/sh
# Read the host's current package lists without refreshing them.
set -eu
export LC_ALL=C
printf 'raytchet-system-runner-v1\n'
hostname
state=$(systemctl is-active gitlab-runner 2>/dev/null || true)
printf '%s\n' "${state:-unknown}"
if command -v gitlab-runner >/dev/null; then
  gitlab-runner --version | awk 'NR == 1 { print $2 }'
else
  printf 'unavailable\n'
fi
df -hP / | awk 'NR == 2 {print $4 " free of " $2 " (" $5 " used)"}'
if packages=$(timeout 10 apt-get -s -o Debug::NoLocking=true upgrade 2>/dev/null); then
  printf '%s\n' "$packages" | awk '$1 == "Inst" { count++ } END { print count + 0 }'
else
  printf 'unavailable\n'
fi
