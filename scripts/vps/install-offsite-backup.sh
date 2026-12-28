#!/usr/bin/env bash
# One-time install of the off-server backup copies on the production VPS.
# First create the bucket, its rules and its access key: docs/operations.md,
# "Off-server copies". Then, from the Mac repository root:
#   D=$(ssh khanect-vps mktemp -d)
#   scp -r scripts/vps "khanect-vps:$D/"
#   ssh -t khanect-vps "sudo bash $D/vps/install-offsite-backup.sh; sudo rm -rf $D"
# Asks for the access key without echoing the secret, proves the setup and
# makes the first copies before it enables the timer. Re-running updates the
# program and units and keeps the saved settings; add --new-settings after the
# script's name to enter them again. Nothing is replaced until the check passes.
set -euo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"
CONFIG=/etc/khanect/kawave-offsite.env
STATUS=/var/lib/khanect-kawave-offsite/status.json
PROGRAM=/usr/local/sbin/khanect-kawave-offsite

[ "$(id -u)" = 0 ] || { echo "run with sudo" >&2; exit 1; }
python3 -c 'import sys; sys.exit(sys.version_info < (3, 9))' || { echo "python3 >= 3.9 required" >&2; exit 1; }
test -s /etc/khanect/kawave-backup.key || { echo "backup key not found" >&2; exit 1; }
test -d /srv/khanect/backups/khanect-kawave || { echo "backup folder not found" >&2; exit 1; }

SETTINGS=$CONFIG
if [ ! -s "$CONFIG" ] || [ "${1:-}" = --new-settings ]; then
  read -rp "S3 endpoint (https://<account id>.r2.cloudflarestorage.com): " endpoint
  read -rp "Bucket name: " bucket
  read -rp "Access Key ID: " key_id
  read -rsp "Secret Access Key (input hidden): " secret; echo
  for value in "$endpoint" "$bucket" "$key_id" "$secret"; do
    [ -n "$value" ] || { echo "a value is missing; nothing was saved" >&2; exit 1; }
  done
  SETTINGS=$(mktemp "$CONFIG.XXXXXX")
  trap 'rm -f "$SETTINGS"' EXIT
  (umask 077; printf 'OFFSITE_ENDPOINT=%s\nOFFSITE_BUCKET=%s\nOFFSITE_ACCESS_KEY_ID=%s\nOFFSITE_SECRET_ACCESS_KEY=%s\n' \
    "$endpoint" "$bucket" "$key_id" "$secret" > "$SETTINGS")
  unset secret
else
  echo "keeping the settings in $CONFIG"
fi
chmod 0600 "$SETTINGS"; chown root:root "$SETTINGS"

# This version proves itself before it takes the installed one's place.
if ! python3 "$HERE/kawave-offsite-backup.py" --config "$SETTINGS" check; then
  if systemctl is-enabled --quiet khanect-kawave-offsite.timer 2>/dev/null; then
    echo "Nothing was changed; the version installed before still runs every hour." >&2
  else
    echo "Nothing was installed." >&2
  fi
  echo "Fix the reason above and run this again;" >&2
  echo "to enter the settings again, add --new-settings after the script's name." >&2
  exit 1
fi
if [ "$SETTINGS" != "$CONFIG" ]; then
  mv "$SETTINGS" "$CONFIG"
  trap - EXIT
  echo "settings saved to $CONFIG (root only)"
fi

install -m 0755 -o root -g root "$HERE/kawave-offsite-backup.py" "$PROGRAM"
install -m 0644 -o root -g root "$HERE/khanect-kawave-offsite.service" /etc/systemd/system/
install -m 0644 -o root -g root "$HERE/khanect-kawave-offsite.timer" /etc/systemd/system/
systemctl daemon-reload
echo "making the first copies"
if ! systemctl start khanect-kawave-offsite.service; then
  journalctl -u khanect-kawave-offsite.service -n 20 --no-pager >&2
  exit 1
fi
systemctl enable --now khanect-kawave-offsite.timer
"$PROGRAM" list
systemctl list-timers khanect-kawave-offsite.timer --no-pager
echo
if ! grep -q "^KHANECT_BACKUP_STATUS_FILE=$STATUS\$" /etc/khanect/kawave.env; then
  echo "For the Console's System page, add this line to /etc/khanect/kawave.env"
  echo "and restart khanect-kawave-api.service:"
  echo "  KHANECT_BACKUP_STATUS_FILE=$STATUS"
fi
