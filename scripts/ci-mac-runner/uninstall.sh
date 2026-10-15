#!/bin/bash
# Removes the Mac CI runner: CI stops choosing this Mac first, then the runner is deregistered
# and its hidden account, files and service are deleted. Run in Terminal as yourself:
#   bash scripts/ci-mac-runner/uninstall.sh
set -euo pipefail
script_dir=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
source "$script_dir/common.sh"

if [[ ${1:-} != --privileged ]]; then
  [[ $EUID -ne 0 ]] || fail "run as yourself, not with sudo"
  gh variable delete KAWAVE_MAC_RUNNER_HOST --repo "$repository" 2>/dev/null || true
  token=$(gh api -X POST "repos/$repository/actions/runners/remove-token" --jq .token)
  sudo /usr/bin/env KAWAVE_RUNNER_TOKEN="$token" /bin/bash "$script_dir/uninstall.sh" --privileged
  runner_id=$(gh api "repos/$repository/actions/runners" --jq ".runners[] | select(.name == \"$runner_name\") | .id")
  [[ -z $runner_id ]] || gh api -X DELETE "repos/$repository/actions/runners/$runner_id"
  echo "Mac runner removed. CI runs every job on the VPS."
  exit 0
fi

[[ $EUID -eq 0 ]] || fail "--privileged is internal to this script"
launchctl bootout "system/$service" 2>/dev/null || true
rm -f "$plist"
if [[ -f $runner_dir/.runner ]]; then
  (cd "$runner_dir" && sudo -u "$account" -H ./config.sh remove --token "$KAWAVE_RUNNER_TOKEN") || true
fi
dscl . -delete "/Users/$account" 2>/dev/null || true
dscl . -delete "/Groups/$account" 2>/dev/null || true
rm -rf "$home_dir"
