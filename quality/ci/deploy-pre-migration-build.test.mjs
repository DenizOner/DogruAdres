import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import test from "node:test"

const workflow = readFileSync(new URL("../../.github/workflows/deploy-oracle.yml", import.meta.url), "utf8").replace(/\r\n/g, "\n")
const step = workflow.split("- name: Check main for changes, build, and restart services")[1]?.split("\n      - name:")[0] ?? ""

function at(needle, label) {
  const index = step.indexOf(needle)
  assert.notEqual(index, -1, `missing deployment step marker: ${label}`)
  return index
}

test("both production builds complete before backup and any database migration", () => {
  const apiBuild = at('cd "$HOME/DogruAdres/packages/api"\n          bun run build', "API build")
  const storefrontBuild = at('cd "$HOME/DogruAdres/apps/storefront"\n          bun run build', "Storefront build")
  const backup = at('BACKUP_FILE="$BACKUP_DIR/pre-migrate-', "pre-migration backup file")
  const verifiedBackup = at('test -s "$BACKUP_FILE"', "non-empty verified backup")
  const migrate = at("bun x medusa db:migrate", "Medusa migration")
  const restart = at("pm2 restart all --update-env", "PM2 restart")

  assert.ok(apiBuild < storefrontBuild, "API build must generate routes before Storefront build")
  assert.ok(storefrontBuild < backup, "Storefront build must finish before production backup/migration window")
  assert.ok(backup < verifiedBackup && verifiedBackup < migrate, "non-empty verified backup must precede migration")
  assert.ok(migrate < restart, "services restart only after migration")
})

test("failed builds cannot reach database migration or PM2 restart under strict shell mode", () => {
  assert.match(step, /set -euo pipefail/)
  const apiBuild = at('cd "$HOME/DogruAdres/packages/api"\n          bun run build', "API build")
  const storefrontBuild = at('cd "$HOME/DogruAdres/apps/storefront"\n          bun run build', "Storefront build")
  const migrate = at("bun x medusa db:migrate", "Medusa migration")
  const restart = at("pm2 restart all --update-env", "PM2 restart")
  assert.ok(apiBuild < migrate)
  assert.ok(storefrontBuild < migrate)
  assert.ok(migrate < restart)
})
