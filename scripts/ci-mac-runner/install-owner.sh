#!/bin/bash
# Second Mac CI runner, under your own macOS account. Unlike install.sh's hidden account it can
# use your Docker Desktop, so it also takes the integration tests and the security audit. Jobs run
# as you and can read your home folder; the repository is private, so only workflows from its
# own collaborators run here. Rust and Cargo get their own folders inside the runner, so CI
# never changes your default toolchain, and CI cleanup leaves your pnpm store and Docker alone.
#
# Run in Terminal from the repository root as yourself (no password needed):
#   bash scripts/ci-mac-runner/install-owner.sh
# Re-running repairs the service and settings. uninstall-owner.sh removes it.
set -euo pipefail
script_dir=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
source "$script_dir/common.sh"

owner_runner_dir=$HOME/actions-runner-kawave
owner_plist=$HOME/Library/LaunchAgents/$owner_service.plist
# rustup's proxies and Docker Desktop's CLI live outside the hidden account's path.
owner_path=$HOME/.cargo/bin:/Applications/Docker.app/Contents/Resources/bin:$runner_path

[[ $EUID -ne 0 ]] || fail "run as yourself, not with sudo"
[[ $(uname -s) == Darwin && $(uname -m) == arm64 ]] || fail "Apple silicon macOS only"
gh auth status >/dev/null 2>&1 || fail "log in with 'gh auth login' first"
PATH=$owner_path command -v docker >/dev/null || fail "install Docker Desktop first"
PATH=$owner_path command -v rustup >/dev/null || fail "install Rust with rustup first"
PATH=$owner_path command -v cargo-audit >/dev/null || fail "install cargo-audit first: cargo install cargo-audit --locked"
[[ -x "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" ]] || fail "install Google Chrome first (PDF tests)"

if [[ ! -f $owner_runner_dir/.runner ]]; then
  release=$(gh api repos/actions/runner/releases/latest)
  tag=$(python3 -c 'import json, sys; print(json.load(sys.stdin)["tag_name"])' <<<"$release")
  sha=$(python3 -c '
import json, re, sys
body = json.load(sys.stdin)["body"]
match = re.search(r"<!-- BEGIN SHA osx-arm64 -->([0-9a-f]{64})<!-- END SHA osx-arm64 -->", body)
print(match.group(1) if match else "")' <<<"$release")
  [[ $tag =~ ^v[0-9]+\.[0-9]+\.[0-9]+$ && $sha =~ ^[0-9a-f]{64}$ ]] || fail "cannot read the runner release checksum"
  download=$(mktemp -d)
  trap 'rm -rf "$download"' EXIT
  tarball="$download/runner.tar.gz"
  curl -fsSL -o "$tarball" \
    "https://github.com/actions/runner/releases/download/$tag/actions-runner-osx-arm64-${tag#v}.tar.gz"
  echo "$sha  $tarball" | shasum -a 256 -c - >/dev/null || fail "runner download checksum differs"
  rm -rf "$owner_runner_dir"
  install -d -m 700 "$owner_runner_dir"
  tar -xzf "$tarball" -C "$owner_runner_dir"
  token=$(gh api -X POST "repos/$repository/actions/runners/registration-token" --jq .token)
  (cd "$owner_runner_dir" && ./config.sh --unattended --url "https://github.com/$repository" \
    --token "$token" --name "$owner_runner_name" --labels "$owner_runner_labels" --work _work --replace)
fi

launchctl bootout "gui/$(id -u)/$owner_service" 2>/dev/null || true
install -m 755 "$script_dir/job-started-owner.sh" "$owner_runner_dir/job-started.sh"
mkdir -p "$owner_runner_dir/rustup" "$owner_runner_dir/cargo"
# KAWAVE_CI_PERSONAL_ACCOUNT keeps CI cleanup away from your own pnpm store and Docker.
printf '%s\n' "LANG=en_US.UTF-8" "TZ=UTC" "KAWAVE_CI_PERSONAL_ACCOUNT=1" \
  "RUSTUP_HOME=$owner_runner_dir/rustup" "CARGO_HOME=$owner_runner_dir/cargo" \
  "ACTIONS_RUNNER_HOOK_JOB_STARTED=$owner_runner_dir/job-started.sh" > "$owner_runner_dir/.env"
printf '%s\n' "$owner_path" > "$owner_runner_dir/.path"
mkdir -p "$(dirname "$owner_plist")"
cat > "$owner_plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>$owner_service</string>
  <key>ProgramArguments</key><array><string>$owner_runner_dir/run.sh</string></array>
  <key>WorkingDirectory</key><string>$owner_runner_dir</string>
  <key>EnvironmentVariables</key>
  <dict>
    <key>PATH</key><string>$owner_path</string>
    <key>LANG</key><string>en_US.UTF-8</string>
    <key>TZ</key><string>UTC</string>
  </dict>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>ThrottleInterval</key><integer>30</integer>
  <key>ProcessType</key><string>Interactive</string>
  <key>StandardOutPath</key><string>/dev/null</string>
  <key>StandardErrorPath</key><string>/dev/null</string>
</dict>
</plist>
PLIST
plutil -lint "$owner_plist" >/dev/null
launchctl bootstrap "gui/$(id -u)" "$owner_plist"
for _ in $(seq 1 24); do
  status=$(gh api "repos/$repository/actions/runners" \
    --jq ".runners[] | select(.name == \"$owner_runner_name\") | .status")
  if [[ $status == online ]]; then
    echo "Runner $owner_runner_name is online. It runs while you are logged in to this Mac."
    exit 0
  fi
  sleep 5
done
fail "runner did not come online; check 'launchctl print gui/$(id -u)/$owner_service' and $owner_runner_dir/_diag"
