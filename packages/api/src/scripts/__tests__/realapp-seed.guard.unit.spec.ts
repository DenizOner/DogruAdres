import { assertRealappSeedEnvironment } from "../realapp-seed-guard"
import { Client } from "@medusajs/framework/pg"
jest.mock("@medusajs/framework/pg",()=>({Client:jest.fn()}))
import prepareRealappSeedEmailProof, { ensureRealappSeedEmailProof } from "../realapp-seed-native-proof"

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

describe("realapp seed native-proof preflight", () => {
  const originalPassword = process.env.REALAPP_SEED_PASSWORD
  const originalDatabaseUrl = process.env.DATABASE_URL
  const originalNodeEnv = process.env.NODE_ENV

  afterEach(() => {
    if (originalPassword === undefined) delete process.env.REALAPP_SEED_PASSWORD
    else process.env.REALAPP_SEED_PASSWORD = originalPassword
    if (originalDatabaseUrl === undefined) delete process.env.DATABASE_URL
    else process.env.DATABASE_URL = originalDatabaseUrl
    if (originalNodeEnv === undefined) delete process.env.NODE_ENV
    else process.env.NODE_ENV = originalNodeEnv
  })

  const setup = (options: {
    existingUser?: boolean
    registrationSuccess?: boolean
    identityRows?: any[]
    proofExisting?: any[]
    proofCount?: number
  } = {}) => {
    process.env.NODE_ENV = "test"
    process.env.REALAPP_SEED_PASSWORD = "Disposable9!password"
    process.env.DATABASE_URL = "postgres://synthetic.invalid/fixture"
    const calls: string[] = []
    const auth = {
      register: jest.fn(async () => {
        calls.push("auth.register")
        return options.registrationSuccess === false
          ? { success: false }
          : { success: true, authIdentity: { id: "authid_realapp" } }
      }),
      updateAuthIdentities: jest.fn(async () => { calls.push("auth.updateAuthIdentities") }),
    }
    const users = {
      listUsers: jest.fn(async () => {
        calls.push("user.listUsers")
        return options.existingUser ? [{ id: "user_realapp" }] : []
      }),
      createUsers: jest.fn(async () => {
        calls.push("user.createUsers")
        return { id: "user_realapp" }
      }),
    }
    const container = { resolve: (key: string) => key === "auth" ? auth : users }
    const pg = {
      connect: jest.fn(async () => { calls.push("pg.connect") }),
      query: jest.fn(async (sql: string) => {
        calls.push(sql.startsWith("select a.id") ? "identity.lookup" : "verification.query")
        if (sql.startsWith("select a.id")) return { rows: options.identityRows ?? [{ id: "authid_realapp" }] }
        if (sql.includes("select id, verified_at from auth_verification")) return { rows: options.proofExisting ?? [] }
        if (sql.includes("select count(*)::int as count from auth_verification")) return { rows: [{ count: options.proofCount ?? 1 }] }
        return { rows: [] }
      }),
      end: jest.fn(async () => { calls.push("pg.end") }),
    }
    const Client = class {
      connect = pg.connect
      query = pg.query
      end = pg.end
      constructor(config: { connectionString?: string }) {
        calls.push("pg.construct")
        expect(config.connectionString).toBe(process.env.DATABASE_URL)
      }
    }
    return { container, auth, users, pg, Client, calls }
  }

  it("creates a native synthetic user and commits email proof before the Person seeder runs", async () => {
    const f = setup()
    await prepareRealappSeedEmailProof({ container: f.container } as any, { Client: f.Client })
    expect(f.users.createUsers).toHaveBeenCalledWith({ email: "realapp-owner@example.invalid" })
    expect(f.auth.register).toHaveBeenCalledTimes(1)
    expect(f.auth.updateAuthIdentities).toHaveBeenCalledWith([
      { id: "authid_realapp", app_metadata: { user_id: "user_realapp" } },
    ])
    expect(f.calls.indexOf("identity.lookup")).toBeGreaterThan(f.calls.indexOf("auth.updateAuthIdentities"))
    expect(f.pg.query.mock.calls.some(([sql]) => String(sql).includes("insert into auth_verification"))).toBe(true)
    expect(f.calls.indexOf("pg.end")).toBeGreaterThan(f.calls.indexOf("identity.lookup"))
  })

  it("reuses an existing synthetic user and an already-verified native proof", async () => {
    const f = setup({ existingUser: true, proofExisting: [{ id: "authver_existing", verified_at: new Date() }] })
    await prepareRealappSeedEmailProof({ container: f.container } as any, { Client: f.Client })
    expect(f.users.createUsers).not.toHaveBeenCalled()
    expect(f.auth.register).not.toHaveBeenCalled()
    expect(f.auth.updateAuthIdentities).not.toHaveBeenCalled()
    expect(f.pg.query.mock.calls.some(([sql]) => String(sql).includes("insert into auth_verification") || String(sql).includes("update auth_verification"))).toBe(false)
  })

  it("fails closed when native emailpass registration does not return an identity", async () => {
    const f = setup({ registrationSuccess: false })
    await expect(prepareRealappSeedEmailProof({ container: f.container } as any, { Client: f.Client }))
      .rejects.toThrow("seed auth registration failed")
    expect(f.pg.connect).not.toHaveBeenCalled()
  })

  it("refuses missing or ambiguous native emailpass identities and always closes PostgreSQL", async () => {
    for (const identityRows of [[], [{ id: "one" }, { id: "two" }]]) {
      const f = setup({ identityRows })
      await expect(prepareRealappSeedEmailProof({ container: f.container } as any, { Client: f.Client }))
        .rejects.toThrow("exactly one synthetic emailpass identity")
      expect(f.pg.end).toHaveBeenCalledTimes(1)
    }
  })

  it("refuses to seed without the disposable fixture password", async () => {
    const f = setup()
    delete process.env.REALAPP_SEED_PASSWORD
    await expect(prepareRealappSeedEmailProof({ container: f.container } as any, { Client: f.Client }))
      .rejects.toThrow("REALAPP_SEED_PASSWORD is required")
    expect(f.users.listUsers).not.toHaveBeenCalled()
  })
  it("uses the installed PostgreSQL client when no override is supplied",async()=>{
    const f=setup({
      existingUser:true,
      proofExisting:[{id:"authver_existing",verified_at:new Date()}],
    })
    const defaultClient=Client as unknown as jest.Mock
    defaultClient.mockImplementation(()=>f.pg)
    try{
      await prepareRealappSeedEmailProof({container:f.container} as any)
      expect(defaultClient).toHaveBeenCalledWith({connectionString:process.env.DATABASE_URL})
      expect(f.pg.connect).toHaveBeenCalledTimes(1)
      expect(f.pg.end).toHaveBeenCalledTimes(1)
    }finally{
      defaultClient.mockReset()
    }
  })

})

