import { Client } from "@medusajs/framework/pg"
import type { ExecArgs } from "@medusajs/framework/types"
import Foundation from "../modules/dogruadres-access/service"
import { assertRealappSeedEnvironment } from "./realapp-seed-guard"

/**
 * Synthetic Foundation provisioning for the real-application DAST/load
 * acceptance runtime (#751/#752). Mirrors the B22 exec provisioning pattern
 * (native user + emailpass identity + Person + actor mapping + verified
 * login binding) and additionally provisions one Organization with the
 * seeded user as protected Owner, so the real /personal/session login and
 * /organization/* routes work over HTTP against the started server.
 *
 * Seed-phase only: writes happen here, before the server starts serving
 * test traffic. The demo password comes from REALAPP_SEED_PASSWORD
 * (synthetic CI fixture value, never a real credential).
 */
export default async function ({ container }: ExecArgs) {
  assertRealappSeedEnvironment()
  const logger = container.resolve("logger") as unknown as { info: (message: string) => void }
  const password = process.env.REALAPP_SEED_PASSWORD
  if (!password) throw new Error("REFUSED: REALAPP_SEED_PASSWORD is required for the real-app seed")
  const email = "realapp-owner@example.invalid"
  const auth = container.resolve("auth") as any
  const users = container.resolve("user") as any
  const foundation = container.resolve("dogruadresAccess") as unknown as Foundation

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

  const pg = new Client({ connectionString: process.env.DATABASE_URL })
  await pg.connect()
  try {
    const prior = await pg.query(
      "select person_id from da_login_binding where actor_type='user' and actor_id=$1 limit 1",
      [user.id]
    )
    let personId: string
    if (prior.rows.length > 0) {
      personId = prior.rows[0].person_id
      logger.info(`realapp seed: user ${user.id} already bound to person ${personId}, reusing`)
    } else {
      const [person] = await foundation.createPeople([{}])
      personId = person.id
      await foundation.createActorMappings([
        { actor_type: "user", actor_id: user.id, person_id: personId, created_by_actor_type: "user", created_by_actor_id: user.id },
      ] as any)
      await pg.query(
        "insert into da_login_binding(auth_identity_id,person_id,actor_type,actor_id,verified_at) values(" +
          "(select id from auth_identity where app_metadata->>'user_id'=$1 limit 1),$2,'user',$1,now())",
        [user.id, personId]
      )
      logger.info(`realapp seed: provisioned person ${personId} for user ${user.id}`)
    }

    const orgs = await (foundation as any).listOrganizations({ slug: "realapp-ci-org" }, { take: 2 })
    let organizationId: string
    if (orgs?.length) {
      organizationId = orgs[0].id
      logger.info(`realapp seed: organization ${organizationId} already exists, reusing`)
    } else {
      const provisioned: any = await (foundation as any).provisionOrganization({
        name: "RealApp CI Organization",
        slug: "realapp-ci-org",
        provisioned_by: { actor_type: "user", actor_id: user.id },
        initial_owners: [{ actor_type: "user", actor_id: user.id }],
      })
      organizationId = provisioned.organization?.id ?? provisioned.id
      if (!organizationId) throw new Error("REFUSED: provisionOrganization returned no organization id")
      logger.info(`realapp seed: provisioned organization ${organizationId}`)
    }
    // Machine-readable coordinates for the caller workflow (no secrets).
    console.log(JSON.stringify({ email, organization_id: organizationId, person_id: personId }))
  } finally {
    await pg.end()
  }
}
