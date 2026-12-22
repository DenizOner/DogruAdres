import { randomUUID } from "node:crypto"
import { Client } from "@medusajs/framework/pg"
import type { ExecArgs } from "@medusajs/framework/types"
import { assertRealappSeedEnvironment } from "./realapp-seed-guard"

type PgClientLike = {
  connect: () => Promise<unknown>
  query: (sql: string, params?: any[]) => Promise<{ rows: any[] }>
  end: () => Promise<unknown>
}

/**
 * Prepare only the synthetic .invalid principal used by isolated load/DAST
 * runs. This script deliberately runs before the Person/Organization seeder.
 */
export async function ensureRealappSeedEmailProof(
  pg: Pick<PgClientLike, "query">,
  authIdentityId: string,
  email: string,
): Promise<void> {
  const existing = await pg.query(
    "select id, verified_at from auth_verification " +
      "where auth_identity_id = $1 and entity_type = 'email' " +
      "and lower(btrim(entity_id)) = lower(btrim($2)) and deleted_at is null",
    [authIdentityId, email],
  )
  if (existing.rows.length > 1) {
    throw new Error("REFUSED: synthetic account has ambiguous native email proofs")
  }
  if (existing.rows.length === 0) {
    await pg.query(
      "insert into auth_verification " +
        "(id, auth_identity_id, entity_id, entity_type, code_provider, verified_at, requested_at, created_at, updated_at) " +
        "values ($1, $2, $3, 'email', 'token', now(), now(), now(), now())",
      ["authver_" + randomUUID(), authIdentityId, email],
    )
  } else if (!existing.rows[0].verified_at) {
    await pg.query(
      "update auth_verification set verified_at = now(), updated_at = now() " +
        "where id = $1 and auth_identity_id = $2 and deleted_at is null",
      [existing.rows[0].id, authIdentityId],
    )
  }
  const proof = await pg.query(
    "select count(*)::int as count from auth_verification " +
      "where auth_identity_id = $1 and entity_type = 'email' " +
      "and lower(btrim(entity_id)) = lower(btrim($2)) " +
      "and verified_at is not null and deleted_at is null",
    [authIdentityId, email],
  )
  if (Number(proof.rows[0]?.count) !== 1) {
    throw new Error("REFUSED: native verified-email fixture was not established")
  }
}

/**
 * Idempotent pre-seed phase. Creates/reuses the synthetic native user and
 * establishes exactly one native AuthVerification before realapp-seed.ts
 * creates any Person or actor binding.
 */
export default async function (
  { container }: ExecArgs,
  dependencies?: { createClient?: (connectionString?: string) => PgClientLike },
) {
  assertRealappSeedEnvironment()
  const password = process.env.REALAPP_SEED_PASSWORD
  if (!password) throw new Error("REFUSED: REALAPP_SEED_PASSWORD is required for the real-app seed")
  const email = "realapp-owner@example.invalid"
  const auth = container.resolve("auth") as any
  const users = container.resolve("user") as any

  const existing = await users.listUsers({ email })
  let user: any = existing?.[0]
  if (!user) {
    user = await users.createUsers({ email })
    const registered = await auth.register("emailpass", { body: { email, password } })
    if (!registered.success || !registered.authIdentity) {
      throw new Error("REFUSED: seed auth registration failed")
    }
    await auth.updateAuthIdentities([{ id: registered.authIdentity.id, app_metadata: { user_id: user.id } }])
  }

  const connectionString = process.env.DATABASE_URL
  const pg = dependencies?.createClient
    ? dependencies.createClient(connectionString)
    : new Client({ connectionString })
  await pg.connect()
  try {
    const identities = await pg.query(
      "select a.id from auth_identity a " +
        "join provider_identity p on p.auth_identity_id = a.id " +
        "where a.deleted_at is null and a.app_metadata->>'user_id' = $1 " +
        "and p.provider = 'emailpass' and lower(btrim(p.entity_id)) = lower(btrim($2))",
      [user.id, email],
    )
    if (identities.rows.length !== 1) {
      throw new Error("REFUSED: expected exactly one synthetic emailpass identity")
    }
    await ensureRealappSeedEmailProof(pg, String(identities.rows[0].id), email)
  } finally {
    await pg.end()
  }
}
