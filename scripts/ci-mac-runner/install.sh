#!/bin/bash
# Optional Mac CI runner. Creates a hidden, non-admin `kawave-runner` account with its own group
# and no password, so jobs cannot read your home folder, and starts its GitHub Actions runner at
# boot. While this Mac is online on the tailnet, CI runs the frontend lane here; otherwise on the VPS.
#
# Run in Terminal from the repository root as yourself; it asks for your password once:
#   bash scripts/ci-mac-runner/install.sh
# Re-running repairs the service and settings. scripts/ci-mac-runner/uninstall.sh removes it all.
set -euo pipefail
script_dir=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
source "$script_dir/common.sh"

if [[ ${1:-} != --privileged ]]; then
  [[ $EUID -ne 0 ]] || fail "run as yourself, not with sudo"
  [[ $(uname -s) == Darwin && $(uname -m) == arm64 ]] || fail "Apple silicon macOS only"
  gh auth status >/dev/null 2>&1 || fail "log in with 'gh auth login' first"
  mac_host=$(tailscale status --self --json |
    python3 -c 'import json, sys; print(json.load(sys.stdin)["Self"]["DNSName"].split(".")[0])')
  [[ $mac_host =~ ^[a-z0-9-]+$ ]] || fail "this Mac is not connected to the tailnet"
  release=$(gh api repos/actions/runner/releases/latest)
  tag=$(python3 -c 'import json, sys; print(json.load(sys.stdin)["tag_name"])' <<<"$release")
  sha=$(python3 -c '
import json, re, sys
body = json.load(sys.stdin)["body"]
match = re.search(r"<!-- BEGIN SHA osx-arm64 -->([0-9a-f]{64})<!-- END SHA osx-arm64 -->", body)
print(match.group(1) if match else "")' <<<"$release")
  [[ $tag =~ ^v[0-9]+\.[0-9]+\.[0-9]+$ && $sha =~ ^[0-9a-f]{64}$ ]] || fail "cannot read the runner release checksum"
  token=$(gh api -X POST "repos/$repository/actions/runners/registration-token" --jq .token)
  echo "Installing GitHub Actions runner $tag for hidden user $account. Your password is needed once."
  sudo /usr/bin/env KAWAVE_RUNNER_TAG="$tag" KAWAVE_RUNNER_SHA="$sha" KAWAVE_RUNNER_TOKEN="$token" \
    /bin/bash "$script_dir/install.sh" --privileged
  # CI routes jobs here only once the runner is online, so a failed install never strands a job.
  for _ in $(seq 1 24); do
    status=$(gh api "repos/$repository/actions/runners" \
      --jq ".runners[] | select(.name == \"$runner_name\") | .status")
    if [[ $status == online ]]; then
      gh variable set KAWAVE_MAC_RUNNER_HOST --repo "$repository" --body "$mac_host"
      echo "Runner $runner_name is online. CI sends the frontend lane here while $mac_host is on the tailnet."
      exit 0
    fi
    sleep 5
  done
  fail "runner did not come online; check 'sudo launchctl print system/$service' and $runner_dir/_diag"
fi

# Privileged part, run as root by the first part.
[[ $EUID -eq 0 ]] || fail "--privileged is internal to this script"

free_id() {
  local used
  used=$(dscl . -list "/$1" "$2" | awk '{ print $2 }')
  for id in $(seq 401 499); do
    grep -qx "$id" <<<"$used" || { echo "$id"; return; }
  done
  fail "no free id below 500 for $1"
}

if ! dscl . -read "/Groups/$account" >/dev/null 2>&1; then
  gid=$(free_id Groups PrimaryGroupID)
  dscl . -create "/Groups/$account" PrimaryGroupID "$gid"
  dscl . -create "/Groups/$account" RealName "Kawave CI runner"
  dscl . -create "/Groups/$account" Password '*'
fi
gid=$(dscl . -read "/Groups/$account" PrimaryGroupID | awk '{ print $2 }')
if ! dscl . -read "/Users/$account" >/dev/null 2>&1; then
  uid=$(free_id Users UniqueID)
  dscl . -create "/Users/$account" UniqueID "$uid"
  dscl . -create "/Users/$account" PrimaryGroupID "$gid"
  dscl . -create "/Users/$account" RealName "Kawave CI runner"
  dscl . -create "/Users/$account" NFSHomeDirectory "$home_dir"
  dscl . -create "/Users/$account" UserShell /usr/bin/false
  dscl . -create "/Users/$account" Password '*'
  dscl . -create "/Users/$account" IsHidden 1
fi
install -d -o "$account" -g "$account" -m 700 "$home_dir"
as_runner() { (cd "$runner_dir" && sudo -u "$account" -H "$@"); }

if [[ ! -f $runner_dir/.runner ]]; then
  # Inside the runner's home: root's own temporary folder is closed to the runner account.
  download=$(mktemp -d "$home_dir/.download.XXXXXX")
  trap 'rm -rf "$download"' EXIT
  tarball="$download/runner.tar.gz"
  curl -fsSL -o "$tarball" \
    "https://github.com/actions/runner/releases/download/$KAWAVE_RUNNER_TAG/actions-runner-osx-arm64-${KAWAVE_RUNNER_TAG#v}.tar.gz"
  echo "$KAWAVE_RUNNER_SHA  $tarball" | shasum -a 256 -c - >/dev/null || fail "runner download checksum differs"
  chmod 755 "$download"
  chmod 644 "$tarball"
  rm -rf "$runner_dir"
  install -d -o "$account" -g "$account" -m 700 "$runner_dir"
  as_runner tar -xzf "$tarball" -C "$runner_dir"
  as_runner ./config.sh --unattended --url "https://github.com/$repository" --token "$KAWAVE_RUNNER_TOKEN" \
    --name "$runner_name" --labels "$runner_label" --work _work --replace
fi

# Jobs can write in the runner folder, so root never writes there: a planted symlink would
# otherwise let a job overwrite a system file. The runner account writes its own settings.
launchctl bootout "system/$service" 2>/dev/null || true
as_runner tee "$runner_dir/job-started.sh" < "$script_dir/job-started.sh" >/dev/null
as_runner chmod 755 "$runner_dir/job-started.sh"
# Same timezone and language as the VPS runners, so date tests behave the same.
printf '%s\n' "LANG=en_US.UTF-8" "TZ=UTC" "ACTIONS_RUNNER_HOOK_JOB_STARTED=$runner_dir/job-started.sh" |
  as_runner tee "$runner_dir/.env" >/dev/null
printf '%s\n' "$runner_path" | as_runner tee "$runner_dir/.path" >/dev/null
# Homebrew git saves logins in the Keychain, which this account lacks: every checkout would show
# the owner a "Keychain Not Found" dialog. Jobs authenticate with their own token instead.
as_runner git config --global credential.helper ""

cat > "$plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>$service</string>
  <key>UserName</key><string>$account</string>
  <key>GroupName</key><string>$account</string>
  <key>ProgramArguments</key><array><string>$runner_dir/run.sh</string></array>
  <key>WorkingDirectory</key><string>$runner_dir</string>
  <key>EnvironmentVariables</key>
  <dict>
    <key>HOME</key><string>$home_dir</string>
    <key>USER</key><string>$account</string>
    <key>PATH</key><string>$runner_path</string>
    <key>LANG</key><string>en_US.UTF-8</string>
    <key>TZ</key><string>UTC</string>
  </dict>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>ThrottleInterval</key><integer>30</integer>
  <!-- The runner keeps its own logs in _diag, which CI cleanup trims. -->
  <key>StandardOutPath</key><string>/dev/null</string>
  <key>StandardErrorPath</key><string>/dev/null</string>
</dict>
</plist>
PLIST
chown root:wheel "$plist"
chmod 644 "$plist"
plutil -lint "$plist" >/dev/null
launchctl enable "system/$service"
launchctl bootstrap system "$plist"
