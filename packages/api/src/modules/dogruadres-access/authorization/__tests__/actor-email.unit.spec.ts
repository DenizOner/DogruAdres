import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils"
import { verifiedEmailFor, verifiedEmailForActorContext } from "../actor-email"

function fixture(overrides: {
  actors?: unknown[]
  identities?: unknown[]
  verifications?: unknown[]
} = {}) {
  const graph = jest.fn(async () => ({ data: overrides.actors ?? [{ id: "user_1", email: "User@Example.com " }] }))
  const listAuthIdentities = jest.fn(async () => overrides.identities ?? [
    { id: "authid_1", provider_identities: [{ provider: "emailpass", entity_id: "user@example.com" }] },
  ])
  const listAuthVerifications = jest.fn(async () => overrides.verifications ?? [
    { entity_type: "email", entity_id: "user@example.com", verified_at: new Date("2026-01-01T00:00:00.000Z"), deleted_at: null },
  ])
  const query = { graph }
  const authModule = { listAuthIdentities, listAuthVerifications }
  const scope = {
    resolve: jest.fn((key: unknown) => {
      if (key === ContainerRegistrationKeys.QUERY) return query
      if (key === Modules.AUTH) return authModule
      throw new Error("unexpected resolve key")
    }),
  }
  const req = { scope } as any
  const context = {
    user_metadata: { email: "user@example.com" },
    auth_identity_id: "authid_1",
    auth_provider: "emailpass",
    actor_type: "user",
    actor_id: "user_1",
  }
  return { req, context, graph, listAuthIdentities, listAuthVerifications }
}

describe("verifiedEmailForActorContext (moved from API route, behavior preserved)", () => {
  it("resolves the server-side actor email and returns the normalized verified email", async () => {
    const f = fixture()
    await expect(verifiedEmailForActorContext(f.req, f.context)).resolves.toBe("user@example.com")
    expect(f.graph).toHaveBeenCalledWith({ entity: "user", fields: ["id", "email"], filters: { id: "user_1" } })
    expect(f.listAuthIdentities).toHaveBeenCalledWith({ id: ["authid_1"] }, { relations: ["provider_identities"] })
    expect(f.listAuthVerifications).toHaveBeenCalledWith({ auth_identity_id: "authid_1", entity_type: "email" }, { take: null })
  })

  it.each([
    ["missing identity", { auth_identity_id: undefined }],
    ["missing provider", { auth_provider: undefined }],
    ["missing actor", { actor_id: undefined }],
    ["bad actor type", { actor_type: "robot" }],
  ])("returns null without resolving actors when %s", async (_label, patch) => {
    const f = fixture()
    await expect(verifiedEmailForActorContext(f.req, { ...f.context, ...patch } as any)).resolves.toBeNull()
    expect(f.graph).not.toHaveBeenCalled()
  })

  it.each([
    ["no actor", { actors: [] }],
    ["multiple actors", { actors: [{ id: "a", email: "x@y.z" }, { id: "b", email: "x@y.z" }] }],
    ["actor without email", { actors: [{ id: "user_1", email: 42 }] }],
  ])("returns null when actor graph yields %s", async (_label, overrides) => {
    const f = fixture(overrides as any)
    await expect(verifiedEmailForActorContext(f.req, f.context)).resolves.toBeNull()
  })

  it("rejects a claimed email that differs from the server-resolved actor email", async () => {
    const f = fixture()
    await expect(verifiedEmailForActorContext(f.req, { ...f.context, user_metadata: { email: "other@example.com" } })).resolves.toBeNull()
    expect(f.listAuthIdentities).not.toHaveBeenCalled()
  })

  it.each([
    ["no identities", { identities: [] }],
    ["identity id mismatch", { identities: [{ id: "authid_other", provider_identities: [{ provider: "emailpass", entity_id: "user@example.com" }] }] }],
    ["no provider identity for provider", { identities: [{ id: "authid_1", provider_identities: [{ provider: "google", entity_id: "user@example.com" }] }] }],
    ["duplicate provider identities", { identities: [{ id: "authid_1", provider_identities: [
      { provider: "emailpass", entity_id: "user@example.com" }, { provider: "emailpass", entity_id: "user@example.com" },
    ] }] }],
  ])("returns null when %s", async (_label, overrides) => {
    const f = fixture(overrides as any)
    await expect(verifiedEmailForActorContext(f.req, f.context)).resolves.toBeNull()
  })

  it("returns null when no verified email verification exists for the actor", async () => {
    const f = fixture({ verifications: [{ entity_type: "email", entity_id: "user@example.com", verified_at: null, deleted_at: null }] })
    await expect(verifiedEmailForActorContext(f.req, f.context)).resolves.toBeNull()
  })

  it("verifiedEmailFor delegates with req.auth_context", async () => {
    const f = fixture()
    const req = { scope: f.req.scope, auth_context: f.context } as any
    await expect(verifiedEmailFor(req)).resolves.toBe("user@example.com")
  })
})
