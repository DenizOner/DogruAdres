#!/usr/bin/env bash
set -Eeuo pipefail
umask 077
export PATH="$HOME/.bun/bin:$HOME/.local/bin:$HOME/.npm-global/bin:/usr/local/bin:/usr/bin:/bin:$PATH"

ACTION="$1"
SHA="$2"
RUN_ID="$3"
FORCE="$4"
ROOT="$(printenv DOGRUADRES_DEPLOY_ROOT || true)"
CADDY_FILE="$(printenv DOGRUADRES_CADDYFILE || true)"
[[ -n "$ROOT" ]] || ROOT="$HOME/DogruAdres"
[[ -n "$CADDY_FILE" ]] || CADDY_FILE="/etc/caddy/Caddyfile"

RELEASES="$ROOT/releases"
SHARED="$ROOT/shared"
STATE_DIR="$HOME/.deploy-oracle-state"
MARKER="$HOME/.deploy-oracle-last-success-sha-v2"
STATE_FILE="$STATE_DIR/$RUN_ID.json"
LOCK_DIR="$ROOT/.deploy-activation.lock"
API_PROBE=""
STORE_PROBE=""
ROLLBACK_REQUIRED=false
PRESERVE_STATE=false
ROLLBACK_COMPLETED=false
API_NAME="dogruadres-api"
STORE_NAME="dogruadres-storefront"
BASH_BIN="$(command -v bash)"
NODE_BIN="$(command -v node)"
BUN_BIN="$(command -v bun)"
PM2_BIN="$(command -v pm2)"
DEPLOY_USER="$(id -un)"
PM2_HOME_DIR="${PM2_HOME:-$HOME/.pm2}"
PM2_UNIT="pm2-${DEPLOY_USER}.service"

die() { printf 'ERROR: %s\n' "$1" >&2; exit 1; }
safe_sha() { [[ "$1" =~ ^[0-9a-f]{40}$ ]] || die "Invalid deployment SHA."; }
safe_id() { [[ "$1" =~ ^[A-Za-z0-9._-]{1,100}$ ]] || die "Invalid deployment ID."; }

acquire_lock() {
  if mkdir "$LOCK_DIR" 2>/dev/null; then
    printf '%s\n' "$RUN_ID" > "$LOCK_DIR/run-id" || { rmdir "$LOCK_DIR" 2>/dev/null || true; die "Could not persist deployment lock owner."; }
    chmod 600 "$LOCK_DIR/run-id"
    return 0
  fi

  local owner=""
  if [[ -f "$LOCK_DIR/run-id" ]]; then
    IFS= read -r owner < "$LOCK_DIR/run-id" || true
  fi
  [[ "$owner" == "$RUN_ID" ]] || die "Another deployment run owns the activation lock."
  # The same run may reacquire its lock after an automatic rollback failure.
  return 0
}

release_lock() {
  [[ -d "$LOCK_DIR" ]] || return 0
  local owner=""
  [[ -f "$LOCK_DIR/run-id" ]] || return 1
  IFS= read -r owner < "$LOCK_DIR/run-id" || true
  [[ "$owner" == "$RUN_ID" ]] || return 1
  rm -f "$LOCK_DIR/run-id"
  rmdir "$LOCK_DIR"
}

rollback_exit_cleanup() {
  local exit_code=$?
  trap - EXIT
  if [[ "$ROLLBACK_COMPLETED" == "true" ]]; then
    release_lock || printf 'WARNING: rollback succeeded but its owned lock could not be released.\n' >&2
  else
    printf 'ERROR: explicit rollback failed; state and run-owned activation lock retained for retry.\n' >&2
  fi
  exit "$exit_code"
}

atomic_link() {
  local target="$1" dest="$2" tmp
  tmp="$(dirname "$dest")/.current.$$.$RANDOM.tmp"
  ln -s "$target" "$tmp"
  mv -Tf "$tmp" "$dest"
}
delete_pm2() { "$PM2_BIN" delete "$1" >/dev/null 2>&1 || true; }

health() {
  local api="$1" store="$2" code
  for i in $(seq 1 30); do
    if curl -fsS --connect-timeout 2 --max-time 5 "http://127.0.0.1:$api/health" >/dev/null 2>&1; then break; fi
    [[ "$i" -lt 30 ]] || return 1
    sleep 2
  done
  for i in $(seq 1 30); do
    code="$(curl -sS --connect-timeout 2 --max-time 5 -o /dev/null -w '%{http_code}' "http://127.0.0.1:$store/tr" 2>/dev/null || true)"
    [[ "$code" == "200" || "$code" == "307" ]] && return 0
    [[ "$i" -lt 30 ]] || return 1
    sleep 2
  done
  return 1
}

start_api() {
  env NODE_ENV=production PORT="$3" "$PM2_BIN" start "$BASH_BIN" \
    --name "$1" --cwd "$2" --interpreter none -- \
    -c "exec \"$BUN_BIN\" start" >/dev/null
}
start_store_legacy() {
  env NODE_ENV=production PORT="$3" "$PM2_BIN" start "$BASH_BIN" \
    --name "$1" --cwd "$2" --interpreter none -- \
    -c "exec \"$BUN_BIN\" run start -p 8000" >/dev/null
}
# Next standalone output is served by its generated server.js from that directory.
start_store_standalone() {
  local name="$1" standalone_dir="$2" port="$3"
  env NODE_ENV=production PORT="$port" HOSTNAME=127.0.0.1 "$PM2_BIN" start "$NODE_BIN" \
    --name "$name" --cwd "$standalone_dir" --interpreter none -- server.js >/dev/null
}

capture_state() {
  local pm2_json="$1" previous_link="$2" previous_marker="$3"
  "$NODE_BIN" - "$pm2_json" "$STATE_FILE" "$ROOT" "$previous_link" "$previous_marker" <<'NODE'
const fs = require("node:fs");
const path = require("node:path");
const [input, output, root, previousLink, previousMarker] = process.argv.slice(2);
const list = JSON.parse(fs.readFileSync(input, "utf8"));
const map = new Map(list.map(p => [p.name || p.pm2_env?.name, p]));
function get(name, kind) {
  const p = map.get(name);
  if (!p) throw new Error("Missing PM2 process: " + name);
  const e = p.pm2_env || {};
  if (e.status !== "online") throw new Error("PM2 process is not online: " + name);
  const cwd = e.pm_cwd || p.pm_cwd;
  const legacy = path.join(root, kind === "api" ? "packages/api" : "apps/storefront");
  if (!cwd || !(cwd === legacy || cwd.startsWith(path.join(root, "releases") + path.sep))) {
    throw new Error("Unexpected PM2 CWD: " + name);
  }
  const script = e.pm_exec_path || p.pm_exec_path || "";
  const args = Array.isArray(e.args) ? e.args.map(String).join(" ") :
    (Array.isArray(p.args) ? p.args.map(String).join(" ") : "");
  let launch = "";
  if (kind === "api" && /(^|\/)bash$/.test(script) && /bun.*start/.test(args)) launch = "api-bun";
  if (kind === "store" && /(^|\/)bash$/.test(script) && /bun.*run\s+start.*-p\s+8000/.test(args)) launch = "store-legacy";
  if (kind === "store" && /(^|\/)node$/.test(script) && /server\.js/.test(args)) launch = "store-standalone";
  if (!launch) throw new Error("Unrecognized PM2 launch definition: " + name);
  return { cwd, launch };
}
const state = { previousLink, previousMarker, api: get("dogruadres-api", "api"), store: get("dogruadres-storefront", "store") };
fs.writeFileSync(output, JSON.stringify(state) + "\n", { mode: 0o600, flag: "wx" });
NODE
}

rollback_state() {
  local state="$1"
  [[ -f "$state" ]] || { printf 'ROLLBACK=not-needed\n'; return 0; }
  local fields
  fields="$("$NODE_BIN" - "$state" <<'NODE'
const fs = require("node:fs");
const s = JSON.parse(fs.readFileSync(process.argv[2], "utf8"));
const rows = [s.previousLink || "", s.api.cwd, s.store.cwd, s.store.launch, s.previousMarker || ""];
if (rows.some(x => String(x).includes("\n") || String(x).includes("\r"))) throw new Error("Invalid rollback state.");
for (const row of rows) process.stdout.write(Buffer.from(String(row)).toString("base64") + "\n");
NODE
)"
  local previous_link old_api old_store old_store_type old_marker
  previous_link="$(printf '%s\n' "$fields" | sed -n '1p' | base64 -d)"
  old_api="$(printf '%s\n' "$fields" | sed -n '2p' | base64 -d)"
  old_store="$(printf '%s\n' "$fields" | sed -n '3p' | base64 -d)"
  old_store_type="$(printf '%s\n' "$fields" | sed -n '4p' | base64 -d)"
  old_marker="$(printf '%s\n' "$fields" | sed -n '5p' | base64 -d)"

  delete_pm2 "$API_NAME"
  delete_pm2 "$STORE_NAME"
  if [[ -n "$previous_link" ]]; then atomic_link "$previous_link" "$ROOT/current"
  elif [[ -L "$ROOT/current" ]]; then rm -f "$ROOT/current"; fi

  start_api "$API_NAME" "$old_api" 9000
  case "$old_store_type" in
    store-legacy) start_store_legacy "$STORE_NAME" "$old_store" 8000 ;;
    store-standalone) start_store_standalone "$STORE_NAME" "$old_store" 8000 ;;
    *) die "Rollback Storefront launch type is unknown." ;;
  esac
  "$PM2_BIN" save >/dev/null
  health 9000 8000 || die "Previous release failed rollback health checks."

  if [[ -n "$old_marker" ]]; then
    printf '%s\n' "$old_marker" > "$MARKER.rollback.$$"
    chmod 600 "$MARKER.rollback.$$"
    mv -f "$MARKER.rollback.$$" "$MARKER"
  else
    rm -f "$MARKER"
  fi
  rm -f "$state"
  printf 'ROLLBACK=success\n'
}

preserve_env() {
  local source="$1" dest="$2"
  mkdir -p "$(dirname "$dest")"
  if [[ -f "$dest" ]]; then chmod 600 "$dest"; return; fi
  [[ -f "$source" ]] || return 0
  install -m 600 "$source" "$dest"
}
link_env() {
  local dir="$1" name="$2" shared="$3"
  [[ -f "$shared" ]] || return 0
  rm -f "$dir/$name"
  ln -s "$shared" "$dir/$name"
}
prepare_shared() {
  mkdir -p "$SHARED/env/api" "$SHARED/env/store" "$SHARED/env/root" "$SHARED/uploads"
  chmod 700 "$SHARED" "$SHARED/env" "$SHARED/env/api" "$SHARED/env/store" "$SHARED/env/root" "$SHARED/uploads"
  preserve_env "$ROOT/packages/api/.env" "$SHARED/env/api/.env"
  [[ -f "$SHARED/env/api/.env" ]] || die "Existing API .env was not found."
  preserve_env "$ROOT/apps/storefront/.env" "$SHARED/env/store/.env"
  preserve_env "$ROOT/apps/storefront/.env.local" "$SHARED/env/store/.env.local"
  preserve_env "$ROOT/apps/storefront/.env.production" "$SHARED/env/store/.env.production"
  preserve_env "$ROOT/apps/storefront/.env.production.local" "$SHARED/env/store/.env.production.local"
  preserve_env "$ROOT/.env" "$SHARED/env/root/.env"
  if [[ ! -f "$SHARED/.initialized" ]]; then
    if [[ -d "$ROOT/packages/api/static" ]]; then
      cp -a "$ROOT/packages/api/static/." "$SHARED/uploads/"
    fi
    : > "$SHARED/.initialized"
    chmod 600 "$SHARED/.initialized"
  fi
}
wire_release_env() {
  local release="$1"
  link_env "$release/packages/api" ".env" "$SHARED/env/api/.env"
  link_env "$release" ".env" "$SHARED/env/root/.env"
  link_env "$release/apps/storefront" ".env" "$SHARED/env/store/.env"
  link_env "$release/apps/storefront" ".env.local" "$SHARED/env/store/.env.local"
  link_env "$release/apps/storefront" ".env.production" "$SHARED/env/store/.env.production"
  link_env "$release/apps/storefront" ".env.production.local" "$SHARED/env/store/.env.production.local"
  rm -rf "$release/packages/api/static"
  ln -s "$SHARED/uploads" "$release/packages/api/static"
}
wire_standalone_env() {
  local standalone="$1"
  for name in .env .env.local .env.production .env.production.local; do
    local shared="$SHARED/env/store/$name"
    if [[ -f "$shared" ]]; then rm -f "$standalone/$name"; ln -s "$shared" "$standalone/$name"; fi
  done
}

check_caddy() {
  [[ -r "$CADDY_FILE" ]] || die "Caddyfile is unavailable."
  grep -Eq 'reverse_proxy[[:space:]]+127\.0\.0\.1:9000' "$CADDY_FILE" || die "Caddy API proxy target changed."
  grep -Eq 'reverse_proxy[[:space:]]+127\.0\.0\.1:8000' "$CADDY_FILE" || die "Caddy Storefront proxy target changed."
  local matcher host
  for matcher in '/personal*' '/organization*' '/platform*' '/auth*' '/admin*' '/dashboard*' '/seller*' '/store*'; do
    grep -Fq -- "$matcher" "$CADDY_FILE" || die "Caddy API route matcher changed: $matcher"
  done
  for host in dogruadres.net www.dogruadres.net 130-61-233-72.sslip.io; do
    grep -Fq -- "$host" "$CADDY_FILE" || die "Caddy public host mapping changed: $host"
  done
}

validate_pm2_processes() {
  local process_snapshot
  process_snapshot="$(mktemp)"

  if ! PM2_HOME="$PM2_HOME_DIR" "$PM2_BIN" jlist > "$process_snapshot"; then
    rm -f "$process_snapshot"
    die "Could not read the current PM2 process list."
  fi

  if ! "$NODE_BIN" - "$process_snapshot" "$API_NAME" "$STORE_NAME" <<'NODE'
const fs = require("node:fs");
const [file, ...expectedNames] = process.argv.slice(2);
const processes = JSON.parse(fs.readFileSync(file, "utf8"));

for (const name of expectedNames) {
  const process = processes.find((entry) => (entry.name || entry.pm2_env?.name) === name);
  if (!process || process.pm2_env?.status !== "online") {
    throw new Error("Expected PM2 process is missing or not online: " + name);
  }
}
NODE
  then
    rm -f "$process_snapshot"
    die "PM2 must have both production application processes online before boot recovery can be configured."
  fi

  rm -f "$process_snapshot"
}

pm2_unit_matches_expected_user() {
  local unit_user unit_exec unit_env

  unit_user="$(systemctl show "$PM2_UNIT" -p User --value 2>/dev/null || true)"
  unit_exec="$(systemctl show "$PM2_UNIT" -p ExecStart --value 2>/dev/null || true)"
  unit_env="$(systemctl show "$PM2_UNIT" -p Environment --value 2>/dev/null || true)"

  [[ "$unit_user" == "$DEPLOY_USER" ]] || return 1
  [[ "$unit_exec" == *pm2* && "$unit_exec" == *resurrect* ]] || return 1
  [[ " $unit_env " == *" PM2_HOME=$PM2_HOME_DIR "* ]] || return 1
  return 0
}

ensure_pm2_boot_persistence() {
  command -v systemctl >/dev/null 2>&1 || die "systemd is unavailable; PM2 reboot recovery cannot be configured."

  # Never create a boot service from an empty or stale PM2 process list.
  validate_pm2_processes

  # PM2 resurrect restores this snapshot after a VM reboot.
  PM2_HOME="$PM2_HOME_DIR" "$PM2_BIN" save >/dev/null

  local unit_load_state
  unit_load_state="$(systemctl show "$PM2_UNIT" -p LoadState --value 2>/dev/null || true)"

  if [[ "$unit_load_state" == "loaded" ]]; then
    # A dedicated PM2 unit with another user or PM2_HOME is not safe to replace.
    pm2_unit_matches_expected_user || die "Existing $PM2_UNIT does not match the active deployment user or PM2_HOME; refusing to overwrite it."
  else
    # PM2 generates its supported systemd unit. sudo must be non-interactive so
    # unattended deployments fail clearly rather than hanging for a password.
    sudo -n true || die "Passwordless sudo is required to configure PM2 systemd boot recovery."
    sudo -n env "PATH=$PATH" "PM2_HOME=$PM2_HOME_DIR" "$PM2_BIN" startup systemd -u "$DEPLOY_USER" --hp "$HOME" || die "PM2 could not generate its systemd startup unit."
    sudo -n systemctl daemon-reload || die "systemd could not reload the generated PM2 unit."
  fi

  sudo -n systemctl enable --now "$PM2_UNIT" || die "Could not enable and start $PM2_UNIT."
  systemctl is-enabled --quiet "$PM2_UNIT" || die "$PM2_UNIT is not enabled for boot."
  systemctl is-active --quiet "$PM2_UNIT" || die "$PM2_UNIT is not active."
  pm2_unit_matches_expected_user || die "$PM2_UNIT does not point to the expected PM2 user, resurrect command, and PM2_HOME."

  printf 'PASS: PM2 boot recovery is enabled and active for %s (%s).\n' "$DEPLOY_USER" "$PM2_HOME_DIR"
}

# EXIT traps run after activate() returns, so their state must be global.
activation_exit_cleanup() {
  local exit_code=$?
  trap - EXIT
  local cleanup_ok=true

  if [[ "$ROLLBACK_REQUIRED" == "true" ]]; then
    if ! rollback_state "$STATE_FILE"; then
      printf 'ERROR: rollback failed; state and activation lock retained.\n' >&2
      cleanup_ok=false
    fi
  fi

  # The state file is intentionally retained after successful activation until
  # HTTPS verification/finalization has either committed the marker or rolled back.
  if [[ "$PRESERVE_STATE" != "true" && "$cleanup_ok" == "true" ]]; then
    rm -f "$STATE_FILE"
  fi

  if [[ "$cleanup_ok" == "true" ]]; then
    [[ -n "$API_PROBE" ]] && delete_pm2 "$API_PROBE" || true
    [[ -n "$STORE_PROBE" ]] && delete_pm2 "$STORE_PROBE" || true
    release_lock || true
  fi
  exit "$exit_code"
}

resolve_standalone_dir() {
  local root="$1"
  if [[ -f "$root/server.js" ]]; then
    printf '%s\n' "$root"
    return 0
  fi
  if [[ -f "$root/apps/storefront/server.js" ]]; then
    printf '%s\n' "$root/apps/storefront"
    return 0
  fi
  local -a matches=()
  mapfile -t matches < <(find "$root" -type d -name node_modules -prune -o -type f -name server.js -print)
  [[ ${#matches[@]} -eq 1 ]] || die "Expected one standalone server.js entrypoint beneath .next/standalone; found ${#matches[@]}."
  dirname "${matches[0]}"
}

build_release() {
  local sha="$1" id="$2" release="$RELEASES/$2"
  [[ ! -e "$release" ]] || die "Release directory already exists."
  git -C "$ROOT" fetch --no-tags origin main >&2
  [[ "$(git -C "$ROOT" rev-parse origin/main)" == "$sha" ]] || die "origin/main changed."
  git -C "$ROOT" cat-file -e "$sha^{commit}" || die "Pinned commit is unavailable."
  prepare_shared
  mkdir -p "$RELEASES" "$release"
  git -C "$ROOT" archive --format=tar "$sha" | tar -xf - -C "$release"
  wire_release_env "$release"
  # Build tooling and workspace dashboard packages live in devDependencies.
  # Install the full lockfile for build; NODE_ENV=production is applied only to builds/runtime.
  (cd "$release" && env -u NODE_ENV "$BUN_BIN" install --frozen-lockfile) >&2
  (cd "$release/packages/api" && NODE_ENV=production "$BUN_BIN" run build) >&2
  (cd "$release/apps/storefront" && NODE_ENV=production "$BUN_BIN" run build) >&2

  local standalone_root="$release/apps/storefront/.next/standalone"
  local standalone_dir
  standalone_dir="$(resolve_standalone_dir "$standalone_root")"
  [[ -f "$standalone_dir/server.js" ]] || die "Resolved Next standalone server.js is missing."
  if [[ -d "$release/apps/storefront/public" ]]; then
    mkdir -p "$standalone_dir/public"
    cp -a "$release/apps/storefront/public/." "$standalone_dir/public/"
  fi
  if [[ -d "$release/apps/storefront/.next/static" ]]; then
    mkdir -p "$standalone_dir/.next/static"
    cp -a "$release/apps/storefront/.next/static/." "$standalone_dir/.next/static/"
  fi
  wire_standalone_env "$standalone_dir"
  printf '%s\n' "$release"
}

activate() {
  safe_sha "$SHA"
  safe_id "$RUN_ID"
  [[ "$FORCE" == "true" || "$FORCE" == "false" ]] || die "Invalid force flag."
  [[ -d "$ROOT/.git" ]] || die "Existing Git repository is missing."
  check_caddy
  git -C "$ROOT" fetch --no-tags origin main >&2
  [[ "$(git -C "$ROOT" rev-parse origin/main)" == "$SHA" ]] || die "Requested SHA is not current origin/main."

  local previous_marker
  previous_marker="$(cat "$MARKER" 2>/dev/null || true)"
  # Keep VM boot recovery healthy even when the application SHA is unchanged
  # and the release build itself can be skipped.
  ensure_pm2_boot_persistence
  if [[ "$previous_marker" == "$SHA" && "$FORCE" != "true" ]]; then
    printf 'DEPLOY_SKIPPED=true\n'
    return 0
  fi
  [[ -z "$previous_marker" || "$previous_marker" =~ ^[0-9a-f]{40}$ ]] || die "Previous success marker is malformed."
  local baseline
  if [[ -n "$previous_marker" ]]; then baseline="$previous_marker"; else baseline="$(git -C "$ROOT" rev-parse HEAD)"; fi
  safe_sha "$baseline"

  local migration_files
  migration_files="$(git -C "$ROOT" diff --name-only "$baseline" "$SHA" -- 'packages/api/src/**/migrations/**' 'packages/api/migrations/**' || true)"
  [[ -z "$migration_files" ]] || die "Database migration delta detected; refusing deployment."

  if [[ -e "$ROOT/current" && ! -L "$ROOT/current" ]]; then
    die "current exists but is not a symlink; refusing shared-state preparation or activation."
  fi
  mkdir -p "$STATE_DIR"
  chmod 700 "$STATE_DIR"
  acquire_lock

  API_PROBE="dogruadres-api-probe-$RUN_ID"
  STORE_PROBE="dogruadres-storefront-probe-$RUN_ID"
  ROLLBACK_REQUIRED=false
  PRESERVE_STATE=false
  trap activation_exit_cleanup EXIT

  local id="$SHA-$RUN_ID"
  local release
  release="$(build_release "$SHA" "$id")"

  local pm2_json="$STATE_DIR/.pm2-$RUN_ID.json"
  "$PM2_BIN" jlist > "$pm2_json"
  chmod 600 "$pm2_json"
  local previous_link=""
  if [[ -L "$ROOT/current" ]]; then previous_link="$(readlink "$ROOT/current")"
  elif [[ -e "$ROOT/current" ]]; then die "current exists but is not a symlink."
  fi
  capture_state "$pm2_json" "$previous_link" "$previous_marker"
  rm -f "$pm2_json"

  local standalone_dir
  standalone_dir="$(resolve_standalone_dir "$release/apps/storefront/.next/standalone")"
  start_api "$API_PROBE" "$release/packages/api" 19090
  start_store_standalone "$STORE_PROBE" "$standalone_dir" 18080
  health 19090 18080 || die "Release smoke check failed."
  delete_pm2 "$API_PROBE"
  delete_pm2 "$STORE_PROBE"

  ROLLBACK_REQUIRED=true
  delete_pm2 "$API_NAME"
  delete_pm2 "$STORE_NAME"
  start_api "$API_NAME" "$release/packages/api" 9000
  start_store_standalone "$STORE_NAME" "$standalone_dir" 8000
  health 9000 8000 || die "New processes failed local health checks."

  atomic_link "releases/$id" "$ROOT/current"
  "$PM2_BIN" save >/dev/null
  ROLLBACK_REQUIRED=false
  PRESERVE_STATE=true

  printf 'STATE_ID=%s\n' "$RUN_ID"
  printf 'DEPLOYED_SHA=%s\n' "$SHA"
  printf 'ACTIVE_RELEASE=%s\n' "$id"
}

finalize() {
  safe_sha "$SHA"
  safe_id "$RUN_ID"
  [[ -f "$STATE_FILE" ]] || die "Deployment state is missing."
  local remote_sha expected_release current_release pm2_json=""
  acquire_lock
  trap '[[ -z "$pm2_json" ]] || rm -f "$pm2_json"; release_lock || true' EXIT
  remote_sha="$(git -C "$ROOT" ls-remote origin refs/heads/main | awk 'NR==1 {print $1}')"
  [[ "$remote_sha" == "$SHA" ]] || die "origin/main advanced before finalization."
  expected_release="$RELEASES/$SHA-$RUN_ID"
  current_release="$(readlink -f "$ROOT/current" 2>/dev/null || true)"
  [[ "$current_release" == "$expected_release" ]] || die "current symlink does not point at the expected release."
  local standalone_dir
  standalone_dir="$(resolve_standalone_dir "$expected_release/apps/storefront/.next/standalone")"
  pm2_json="$STATE_DIR/.pm2-finalize-$RUN_ID.json"
  "$PM2_BIN" jlist > "$pm2_json"
  chmod 600 "$pm2_json"
  "$NODE_BIN" - "$pm2_json" "$expected_release" "$standalone_dir" <<'NODE'
const fs = require("node:fs");
const path = require("node:path");
const [file, release, standaloneDir] = process.argv.slice(2);
if (!fs.existsSync(path.join(standaloneDir, "server.js")) ||
    !standaloneDir.startsWith(path.join(release, "apps/storefront/.next/standalone") + path.sep)) {
  throw new Error("Resolved standalone server directory is outside the pinned release.");
}
const processes = JSON.parse(fs.readFileSync(file, "utf8"));
const expected = new Map([
  ["dogruadres-api", release + "/packages/api"],
  ["dogruadres-storefront", standaloneDir],
]);
for (const [name, cwd] of expected) {
  const p = processes.find(x => (x.name || x.pm2_env?.name) === name);
  if (!p || p.pm2_env?.status !== "online" || (p.pm2_env?.pm_cwd || p.pm_cwd) !== cwd) {
    throw new Error("PM2 process is not online on the expected release: " + name);
  }
}
NODE
  local tmp="$HOME/.deploy-oracle-last-success-sha-v2.tmp.$$"
  printf '%s\n' "$SHA" > "$tmp"
  chmod 600 "$tmp"
  mv -f "$tmp" "$MARKER"
  # Keep rollback state until a later deliberate retention/cleanup operation.
  rm -f "$pm2_json"
  release_lock
  trap - EXIT
  printf 'DEPLOY_SUCCESS_MARKER_UPDATED=true\n'
}

case "$ACTION" in
  activate) activate ;;
  finalize) finalize ;;
  # Internal contract-test entry point; production workflows use activate/finalize/rollback only.
  test-pm2-boot) ensure_pm2_boot_persistence ;;
  rollback)
    safe_id "$RUN_ID"
    acquire_lock
    ROLLBACK_COMPLETED=false
    trap rollback_exit_cleanup EXIT
    rollback_state "$STATE_FILE"
    ROLLBACK_COMPLETED=true
    ;;
  *) die "Unknown action." ;;
esac
