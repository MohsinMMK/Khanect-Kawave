#!/bin/bash
# Removes the owner runner that install-owner.sh set up: service, registration, folder and caches.
# The hidden-account runner and CI's choice of this Mac stay. Run in Terminal as yourself:
#   bash scripts/ci-mac-runner/uninstall-owner.sh
set -euo pipefail
script_dir=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
source "$script_dir/common.sh"

owner_runner_dir=$HOME/actions-runner-kawave
[[ $EUID -ne 0 ]] || fail "run as yourself, not with sudo"
launchctl bootout "gui/$(id -u)/$owner_service" 2>/dev/null || true
rm -f "$HOME/Library/LaunchAgents/$owner_service.plist"
if [[ -f $owner_runner_dir/.runner ]]; then
  token=$(gh api -X POST "repos/$repository/actions/runners/remove-token" --jq .token)
  (cd "$owner_runner_dir" && ./config.sh remove --token "$token") || true
fi
runner_id=$(gh api "repos/$repository/actions/runners" --jq ".runners[] | select(.name == \"$owner_runner_name\") | .id")
[[ -z $runner_id ]] || gh api -X DELETE "repos/$repository/actions/runners/$runner_id"
rm -rf "$owner_runner_dir"
# Its Rust build cache (up to 15 GiB) and compiled integration tests; other runners' caches stay.
rm -rf "$HOME/.cache/kawave-ci/cargo-target-$owner_runner_name" "$HOME/kawave-ci-handoff"
echo "Owner runner removed. Integration shards and the audit run on the VPS."
