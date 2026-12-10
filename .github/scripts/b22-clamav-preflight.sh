#!/usr/bin/env bash
# Shared B22 runner preflight: ClamAV/AppArmor/Bubblewrap install,
# signature update, official local-only daemon socket ACL.
# Extracted from the duplicated blocks in b22-browser-core and
# closure-20x-b22 (identity-organization-foundation.yml; PR #720
# Denetci Category B follow-up). Job-specific ClamAV cache handling
# and acceptance probes stay in the workflow jobs. CI-only: expects
# GITHUB_ENV to be set by the Actions runner.
set -euo pipefail

if [ -f /etc/apt/apt-mirrors.txt ]; then
  sudo sed -i \
    -e 's#http://azure.archive.ubuntu.com/ubuntu/#https://archive.ubuntu.com/ubuntu/#g' \
    -e 's#https://azure.archive.ubuntu.com/ubuntu/#https://archive.ubuntu.com/ubuntu/#g' \
    /etc/apt/apt-mirrors.txt
fi
sudo apt-get -o Acquire::Retries=1 -o Acquire::http::Timeout=20 \
  -o Acquire::https::Timeout=20 update -qq
sudo DEBIAN_FRONTEND=noninteractive apt-get \
  -o Acquire::Retries=1 -o Acquire::http::Timeout=20 \
  -o Acquire::https::Timeout=20 install -y -qq --no-install-recommends \
  clamav-daemon clamav-freshclam bubblewrap poppler-utils imagemagick \
  apparmor-profiles apparmor-utils acl
test -r /usr/share/apparmor/extra-profiles/bwrap-userns-restrict
sudo install -m 0644 /usr/share/apparmor/extra-profiles/bwrap-userns-restrict \
  /etc/apparmor.d/bwrap-userns-restrict
sudo apparmor_parser -r /etc/apparmor.d/bwrap-userns-restrict
test "$(cat /proc/sys/kernel/apparmor_restrict_unprivileged_userns)" = "1"
sudo systemctl stop clamav-freshclam.service >/dev/null 2>&1 || true
sudo sed -i '/^NotifyClamd[[:space:]]/d' /etc/clamav/freshclam.conf
sudo freshclam --config-file=/etc/clamav/freshclam.conf --stdout
test -s /var/lib/clamav/daily.cvd || test -s /var/lib/clamav/daily.cld
test -s /var/lib/clamav/main.cvd || test -s /var/lib/clamav/main.cld
echo "PASS B22: genuine updated ClamAV database installed"

# Probe unprivileged namespaces. Never change host sysctl, AppArmor,
# service privileges or Docker access to force a test to pass.
/usr/bin/bwrap --unshare-all --new-session --ro-bind /usr /usr \
  --ro-bind-try /lib /lib --ro-bind-try /lib64 /lib64 \
  --proc /proc --dev /dev --tmpfs /tmp -- /usr/bin/true
echo "PASS B22: Ubuntu restricted Bubblewrap namespace with no network"

# The Ubuntu package already provides an AppArmor-confined daemon
# and its local Unix socket. Do not invent a second daemon/socket:
# /usr/sbin/clamd is forbidden from binding under RUNNER_TEMP.
conf=/etc/clamav/clamd.conf
test -r "$conf"
sock=$(awk '$1=="LocalSocket" {print $2}' "$conf" | head -n1)
case "$sock" in
  /run/clamav/clamd.ctl|/var/run/clamav/clamd.ctl) ;;
  *) echo "REFUSED: unexpected ClamAV socket"; exit 1;;
esac
if grep -Eq '^[[:space:]]*TCPSocket[[:space:]]+[0-9]+' "$conf"; then
  echo "REFUSED: ClamAV must have no TCP listener"
  exit 1
fi
sudo systemctl restart clamav-daemon.socket clamav-daemon.service
for attempt in {1..100}; do
  if [ -S "$sock" ] && sudo systemctl is-active --quiet clamav-daemon.service; then break; fi
  sleep 1
done
if [ ! -S "$sock" ] || ! sudo systemctl is-active --quiet clamav-daemon.service; then
  echo "B22 official AppArmor-confined daemon unavailable"
  sudo systemctl status clamav-daemon.service --no-pager --lines=18 || true
  exit 1
fi
sudo setfacl -m "u:$(id -un):rw" "$sock"
test -r "$sock"
echo "PASS B22: official local-only ClamAV daemon and scoped socket ACL"
echo "DOGRUADRES_CLAMD_SOCKET=$sock" >> "$GITHUB_ENV"
echo "DOGRUADRES_B22_SAFE_REVIEW_TEST=true" >> "$GITHUB_ENV"
