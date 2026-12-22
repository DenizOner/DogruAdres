import { assertRealappSeedEnvironment } from "../realapp-seed-guard"
import { ensureRealappSeedEmailProof } from "../realapp-seed"

describe("realapp seed environment guard", () => {
  it("refuses production environments", () => {
    expect(() => assertRealappSeedEnvironment({ NODE_ENV: "production" })).toThrow()
    expect(() => assertRealappSeedEnvironment({ NODE_ENV: "test", MEDUSA_ENVIRONMENT: "production" })).toThrow()
  })

  it("refuses unset or staging-like environments", () => {
    expect(() => assertRealappSeedEnvironment({})).toThrow()
    expect(() => assertRealappSeedEnvironment({ NODE_ENV: "staging" })).toThrow()
  })

  it("accepts test and development environments", () => {
    expect(() => assertRealappSeedEnvironment({ NODE_ENV: "test" })).not.toThrow()
    expect(() => assertRealappSeedEnvironment({ NODE_ENV: "development" })).not.toThrow()
  })
})

describe("realapp seed native mailbox fixture", () => {
  const fixture = (existing: any[], finalCount = 1) => {
    const calls: Array<{ sql: string; params?: any[] }> = []
    const pg = {
      query: async (sql: string, params?: any[]) => {
        calls.push({ sql, params })
        if (sql.includes("select id, verified_at from auth_verification")) return { rows: existing }
        if (sql.includes("select count(*)::int as count from auth_verification")) return { rows: [{ count: finalCount }] }
        if (sql.includes("insert into auth_verification") || sql.includes("update auth_verification")) return { rows: [] }
        throw new Error("Unexpected SQL in synthetic mailbox fixture")
      },
    }
    return { pg, calls }
  }

  it("creates exactly one native verified-email fixture when the synthetic identity has no proof", async () => {
    const f = fixture([])
    await ensureRealappSeedEmailProof(f.pg, "authid_ci_owner", "realapp-owner@example.invalid")
    expect(f.calls.filter(x => x.sql.includes("insert into auth_verification"))).toHaveLength(1)
    expect(f.calls.filter(x => x.sql.includes("update auth_verification"))).toHaveLength(0)
    expect(f.calls.at(-1)?.sql).toContain("verified_at is not null")
  })

  it("confirms an existing pending synthetic proof and verifies its persisted state", async () => {
    const f = fixture([{ id: "authver_pending", verified_at: null }])
    await ensureRealappSeedEmailProof(f.pg, "authid_ci_owner", "realapp-owner@example.invalid")
    expect(f.calls.filter(x => x.sql.includes("update auth_verification"))).toHaveLength(1)
    expect(f.calls.filter(x => x.sql.includes("insert into auth_verification"))).toHaveLength(0)
  })

  it("leaves an already verified synthetic proof unchanged", async () => {
    const f = fixture([{ id: "authver_verified", verified_at: new Date() }])
    await ensureRealappSeedEmailProof(f.pg, "authid_ci_owner", "realapp-owner@example.invalid")
    expect(f.calls.filter(x => x.sql.includes("update auth_verification") || x.sql.includes("insert into auth_verification"))).toHaveLength(0)
  })

  it("refuses multiple active native email proofs rather than choosing one", async () => {
    const f = fixture([{ id: "authver_a", verified_at: null }, { id: "authver_b", verified_at: null }])
    await expect(ensureRealappSeedEmailProof(f.pg, "authid_ci_owner", "realapp-owner@example.invalid"))
      .rejects.toThrow("ambiguous native email proofs")
    expect(f.calls).toHaveLength(1)
  })

  it("fails closed when the verified proof cannot be read back", async () => {
    const f = fixture([], 0)
    await expect(ensureRealappSeedEmailProof(f.pg, "authid_ci_owner", "realapp-owner@example.invalid"))
      .rejects.toThrow("native verified-email fixture was not established")
  })
})

