#!/usr/bin/env bash
# Contract test for the Oracle deployment PM2/systemd boot-recovery guard.
# Every external command is replaced with a temporary test double.

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
DEPLOY_SCRIPT="$SCRIPT_DIR/deploy-oracle-release.sh"
TEST_ROOT="$(mktemp -d)"
trap 'rm -rf "$TEST_ROOT"' EXIT

BIN_DIR="$HOME_DIR/.local/bin"
HOME_DIR="$TEST_ROOT/home"
STATE_DIR="$TEST_ROOT/state"
mkdir -p "$BIN_DIR" "$HOME_DIR/.bun/bin" "$STATE_DIR"

cat > "$BIN_DIR/pm2" <<'PM2'
#!/usr/bin/env bash
set -euo pipefail

case "${1:-}" in
  jlist)
    if [[ "${PM2_TEST_OFFLINE:-false}" == "true" ]]; then
      printf '%s\n' '[{"name":"dogruadres-api","pm2_env":{"status":"online"}},{"name":"dogruadres-storefront","pm2_env":{"status":"stopped"}}]'
    else
      printf '%s\n' '[{"name":"dogruadres-api","pm2_env":{"status":"online"}},{"name":"dogruadres-storefront","pm2_env":{"status":"online"}}]'
    fi
    ;;
  save)
    : > "$TEST_STATE/pm2-saved"
    ;;
  startup)
    printf '%s\n' "$*" >> "$TEST_STATE/startup-calls"
    ;;
  *)
    echo "Unexpected PM2 test command: $*" >&2
    exit 90
    ;;
esac
PM2

cat > "$BIN_DIR/sudo" <<'SUDO'
#!/usr/bin/env bash
set -euo pipefail

[[ "${1:-}" == "-n" ]] && shift

if [[ "${1:-}" == "env" ]]; then
  shift
  while [[ "${1:-}" == *=* ]]; do
    export "$1"
    shift
  done
fi

exec "$@"
SUDO

cat > "$BIN_DIR/systemctl" <<'SYSTEMCTL'
#!/usr/bin/env bash
set -euo pipefail

UNIT_STATE="$TEST_STATE/pm2-unit-installed"
EXPECTED_UNIT="pm2-$TEST_EXPECTED_USER.service"

case "${1:-}" in
  show)
    unit="$2"
    property="$4"
    [[ "$unit" == "$EXPECTED_UNIT" ]] || exit 2

    if [[ "$property" == "LoadState" ]]; then
      if [[ -f "$UNIT_STATE" ]]; then echo loaded; else echo not-found; fi
      exit 0
    fi

    [[ -f "$UNIT_STATE" ]] || exit 1
    case "$property" in
      User) echo "$TEST_EXPECTED_USER" ;;
      ExecStart) echo "$TEST_PM2_BIN resurrect" ;;
      Environment) echo "PM2_HOME=$HOME/.pm2" ;;
      *) echo "Unsupported systemctl property: $property" >&2; exit 3 ;;
    esac
    ;;
  daemon-reload)
    : > "$TEST_STATE/daemon-reloaded"
    ;;
  enable)
    [[ "${2:-}" == "--now" && "${3:-}" == "$EXPECTED_UNIT" ]] || exit 4
    : > "$UNIT_STATE"
    ;;
  is-enabled)
    [[ "${2:-}" == "$EXPECTED_UNIT" && -f "$UNIT_STATE" ]]
    ;;
  is-active)
    [[ "${2:-}" == "$EXPECTED_UNIT" && -f "$UNIT_STATE" ]]
    ;;
  *)
    echo "Unexpected systemctl test command: $*" >&2
    exit 91
    ;;
esac
SYSTEMCTL

cat > "$BIN_DIR/bun" <<'BUN'
#!/usr/bin/env bash
exit 0
BUN

chmod +x "$BIN_DIR/pm2" "$BIN_DIR/sudo" "$BIN_DIR/systemctl" "$BIN_DIR/bun"

export PATH="$BIN_DIR:$PATH"
export HOME="$HOME_DIR"
export TEST_STATE="$STATE_DIR"
export TEST_EXPECTED_USER
TEST_EXPECTED_USER="$(id -un)"
export TEST_PM2_BIN="$BIN_DIR/pm2"

run_guard() {
  env -u PM2_HOME bash "$DEPLOY_SCRIPT" test-pm2-boot "" "" false
}

# First run: the unit is missing, so PM2's supported systemd unit is generated.
run_guard

[[ -f "$STATE_DIR/pm2-saved" ]] || {
  echo "FAIL: the active PM2 process list was not saved." >&2
  exit 1
}
[[ -f "$STATE_DIR/daemon-reloaded" ]] || {
  echo "FAIL: systemd was not reloaded after PM2 generated its unit." >&2
  exit 1
}
[[ -f "$STATE_DIR/pm2-unit-installed" ]] || {
  echo "FAIL: the PM2 systemd unit was not enabled and started." >&2
  exit 1
}
[[ "$(wc -l < "$STATE_DIR/startup-calls")" -eq 1 ]] || {
  echo "FAIL: PM2 startup generation was not called exactly once." >&2
  exit 1
}

# Second run: the valid unit already exists; setup must be idempotent.
run_guard
[[ "$(wc -l < "$STATE_DIR/startup-calls")" -eq 1 ]] || {
  echo "FAIL: an already valid PM2 unit was unnecessarily regenerated." >&2
  exit 1
}

# A stale/offline application list must fail closed and must not rewrite the unit.
if PM2_TEST_OFFLINE=true run_guard >/dev/null 2>&1; then
  echo "FAIL: boot recovery accepted an offline production process." >&2
  exit 1
fi
[[ "$(wc -l < "$STATE_DIR/startup-calls")" -eq 1 ]] || {
  echo "FAIL: failed process validation changed the PM2 startup unit." >&2
  exit 1
}

echo "PASS: PM2 systemd boot recovery is provisioned, verified, idempotent, and fail-closed."
