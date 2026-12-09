#!/usr/bin/env bash
# One-time install of the pull-based auto-deployer on the production VPS.
# From the Mac repository root:
#   scp -r scripts/vps khanect-vps:/tmp/kawave-autodeploy
#   ssh -t khanect-vps 'sudo bash /tmp/kawave-autodeploy/install-autodeploy.sh; sudo rm -rf /tmp/kawave-autodeploy'
# Asks for a fine-grained GitHub token (this repository only; Actions: read,
# Contents: read) without echoing it, runs a dry run, then enables the timer.
# Re-running updates the script and units and keeps the existing token.
set -euo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"
TOKEN_FILE=/etc/khanect/kawave-autodeploy.token
STATE_DIR=/var/lib/khanect-kawave-autodeploy

[ "$(id -u)" = 0 ] || { echo "run with sudo" >&2; exit 1; }
python3 -c 'import sys; sys.exit(sys.version_info < (3, 8))' || { echo "python3 >= 3.8 required" >&2; exit 1; }
command -v docker >/dev/null || { echo "docker not found" >&2; exit 1; }
test -L /opt/khanect-kawave/current || { echo "/opt/khanect-kawave/current is not a symlink" >&2; exit 1; }
test -x /usr/local/sbin/khanect-kawave-backup || { echo "backup helper not found" >&2; exit 1; }

install -m 0755 -o root -g root "$HERE/kawave-autodeploy.py" /usr/local/sbin/khanect-kawave-autodeploy
install -m 0644 -o root -g root "$HERE/khanect-kawave-autodeploy.service" /etc/systemd/system/
install -m 0644 -o root -g root "$HERE/khanect-kawave-autodeploy.timer" /etc/systemd/system/
install -d -m 0700 -o root -g root "$STATE_DIR"
systemctl daemon-reload

if [ ! -s "$TOKEN_FILE" ]; then
  read -rsp "GitHub token (input hidden): " token; echo
  [ -n "$token" ] || { echo "no token given" >&2; exit 1; }
  test -d "$(dirname "$TOKEN_FILE")" || { echo "$(dirname "$TOKEN_FILE") missing" >&2; exit 1; }
  (umask 077; printf '%s\n' "$token" > "$TOKEN_FILE")
  unset token
  echo "token saved to $TOKEN_FILE (root only)"
else
  echo "keeping existing token in $TOKEN_FILE"
fi
chmod 0600 "$TOKEN_FILE"; chown root:root "$TOKEN_FILE"

echo; echo "==> Dry run (downloads and checks the newest release; installs nothing)"
/usr/bin/python3 /usr/local/sbin/khanect-kawave-autodeploy --dry-run \
  || echo "warning: the dry run failed (see above); the files are installed either way" >&2

echo
if systemctl is-enabled --quiet khanect-kawave-autodeploy.timer; then
  # An update: restart the timer so a changed schedule applies, without asking.
  systemctl restart khanect-kawave-autodeploy.timer
  systemctl list-timers khanect-kawave-autodeploy.timer --no-pager
  echo "Timer already enabled; restarted with the new schedule."
  exit 0
fi
read -rp "Enable automatic deploys every minute now? [y/N] " answer || answer=n
if [ "$answer" = y ] || [ "$answer" = Y ]; then
  systemctl enable --now khanect-kawave-autodeploy.timer
  systemctl list-timers khanect-kawave-autodeploy.timer --no-pager
  echo "Follow with: sudo journalctl -u khanect-kawave-autodeploy.service -f"
else
  echo "Not enabled. Later: sudo systemctl enable --now khanect-kawave-autodeploy.timer"
fi
