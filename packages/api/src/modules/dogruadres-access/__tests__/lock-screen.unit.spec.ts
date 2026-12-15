import { DEFAULT_SESSION_POLICY } from "../sessions/session-policy"
import { IdentityAccessDenied, IdentitySessions, digest } from "../sessions/identity-session"

const TOKEN = "A".repeat(43)
const TOKEN_HASH = digest(TOKEN)

describe("lock-screen session state, MFA expiry and idle policy", () => {
  const prevEnv = { ...process.env }
  beforeEach(() => {
    process.env.COOKIE_SECRET = "test-cookie-secret-at-least-32-bytes-long!"
    process.env.DOGRUADRES_IDENTITY_ENABLED = "true"
    process.env.DOGRUADRES_MFA_SETTINGS_ENABLED = "true"
    process.env.DOGRUADRES_MFA_ENROLLMENT_ENABLED = "true"
    process.env.DOGRUADRES_MFA_RUNTIME_ENABLED = "true"
  })
  afterEach(() => {
    process.env = { ...prevEnv }
  })

  it("denies active current() calls while session is locked", async () => {
    const now = Date.now()
    const row = {
      id: TOKEN_HASH,
      person_id: "daprs_1",
      auth_identity_id: "auth_1",
      actor_type: "customer",
      actor_id: "cus_1",
      epoch: 0,
      current_epoch: 0,
      status: "locked",
      created_at: new Date(now - 60_000),
      last_activity_at: new Date(now - 60_000),
      last_strong_auth_at: new Date(now - 60_000),
      mfa_purpose: "full",
      mfa_platform_version: 1,
      mfa_person_version: 1,
      disabled_at: null,
      now_ms: now,
    }
    const execute = jest.fn(async (sql: string) => {
      if (sql.includes("from da_browser_session s")) return [row]
      if (sql.includes("from da_session_policy q")) return [{ ...DEFAULT_SESSION_POLICY, mfa_activated: "true" }]
      return []
    })
    const sessions = new IdentitySessions({ execute })
    await expect(sessions.current(TOKEN)).resolves.toBeNull()
  })

  it("transitions active session to locked on idle timeout instead of revoked/expired", async () => {
    const now = Date.now()
    const row = {
      id: TOKEN_HASH,
      person_id: "daprs_1",
      auth_identity_id: "auth_1",
      actor_type: "customer",
      actor_id: "cus_1",
      epoch: 0,
      current_epoch: 0,
      status: "active",
      created_at: new Date(now - 2_000_000),
      last_activity_at: new Date(now - 1_900_000), // > 1800s idle
      last_strong_auth_at: new Date(now - 2_000_000),
      mfa_purpose: "full",
      mfa_platform_version: 1,
      mfa_person_version: 1,
      disabled_at: null,
      now_ms: now,
    }
    const execute = jest.fn(async (sql: string) => {
      if (sql.includes("from da_browser_session s")) return [row]
      if (sql.includes("from da_session_policy q")) return [{ ...DEFAULT_SESSION_POLICY, mfa_activated: "true" }]
      return []
    })
    const sessions = new IdentitySessions({ execute })
    await expect(sessions.current(TOKEN)).resolves.toBeNull()
    expect(execute.mock.calls.some(([sql]) => sql.includes("set status=case when status='active' then 'locked'"))).toBe(true)
  })

  it("manual lock (idleLock) sets status='locked' and never revokes the session", async () => {
    const now = Date.now()
    const row = {
      id: TOKEN_HASH,
      person_id: "daprs_1",
      auth_identity_id: "auth_1",
      actor_type: "customer",
      actor_id: "cus_1",
      epoch: 0,
      current_epoch: 0,
      status: "active",
      created_at: new Date(now - 60_000),
      last_activity_at: new Date(now - 10_000),
      last_strong_auth_at: new Date(now - 60_000),
      mfa_purpose: "full",
      mfa_platform_version: 1,
      mfa_person_version: 1,
      disabled_at: null,
      now_ms: now,
    }
    const execute = jest.fn(async (sql: string) => {
      if (sql.includes("from da_person_mfa_preference")) return [{ platform: 1, person: 1, mfa_activated: "true" }]
      if (sql.includes("from da_browser_session s")) return [row]
      if (sql.includes("from da_session_policy q")) return [{ ...DEFAULT_SESSION_POLICY, mfa_activated: "true" }]
      return []
    })
    const sessions = new IdentitySessions({ execute })
    await expect(sessions.idleLock(TOKEN)).resolves.toBe(true)
    const sqls = execute.mock.calls.map(([sql]) => String(sql))
    expect(sqls.some((sql) => sql.includes("set status='locked'"))).toBe(true)
    expect(sqls.some((sql) => sql.includes("status='revoked'"))).toBe(false)
    expect(JSON.stringify(execute.mock.calls)).toContain("session.locked")
  })

  it("reports mfa_expired=false within absolute lifetime and unlocks with matching auth_identity_id", async () => {
    const now = Date.now()
    const row = {
      id: TOKEN_HASH,
      person_id: "daprs_1",
      auth_identity_id: "auth_1",
      actor_type: "customer",
      actor_id: "cus_1",
      epoch: 0,
      current_epoch: 0,
      status: "locked",
      display_name: "Deniz Öner",
      created_at: new Date(now - 3600_000), // 1h ago (< 8h)
      last_strong_auth_at: new Date(now - 3600_000),
      mfa_purpose: "full",
      mfa_platform_version: 1,
      mfa_person_version: 1,
      disabled_at: null,
      now_ms: now,
    }
    const execute = jest.fn(async (sql: string) => {
      if (sql.includes("from da_mfa_policy")) return [{ platform: 1, person: 1, mfa_activated: "true" }]
      if (sql.includes("from da_browser_session s")) return [row]
      if (sql.includes("from da_session_policy q")) return [{ ...DEFAULT_SESSION_POLICY, mfa_activated: "true" }]
      if (sql.includes("update da_browser_session set status='active'")) return [{ id: TOKEN_HASH }]
      return []
    })
    const sessions = new IdentitySessions({ execute })
    const state = await sessions.lockState(TOKEN)
    expect(state).toMatchObject({ status: "locked", display_name: "Deniz Öner", mfa_expired: false })
    const unlocked = await sessions.unlock(TOKEN, "auth_1")
    expect(unlocked.person_id).toBe("daprs_1")
    await expect(sessions.unlock(TOKEN, "auth_other")).rejects.toThrow(IdentityAccessDenied)
  })

  it("revokes a locked session when logout(token, false, false) is called", async () => {
    const now = Date.now()
    const row = {
      id: TOKEN_HASH,
      person_id: "daprs_1",
      auth_identity_id: "auth_1",
      actor_type: "customer",
      actor_id: "cus_1",
      epoch: 0,
      current_epoch: 0,
      status: "locked",
      display_name: "Deniz Öner",
      created_at: new Date(now - 3600_000),
      last_strong_auth_at: new Date(now - 3600_000),
      mfa_purpose: "full",
      mfa_platform_version: 1,
      mfa_person_version: 1,
      disabled_at: null,
      now_ms: now,
    }
    const execute = jest.fn(async (sql: string) => {
      if (sql.includes("from da_mfa_policy")) return [{ platform: 1, person: 1, mfa_activated: "true" }]
      if (sql.includes("from da_browser_session s")) return [row]
      if (sql.includes("from da_session_policy q")) return [{ ...DEFAULT_SESSION_POLICY, mfa_activated: "true" }]
      return []
    })
    const sessions = new IdentitySessions({ execute })
    await sessions.logout(TOKEN, false, false)
    expect(execute.mock.calls.some(([sql]) => sql.includes("set status='revoked' where status in ('active','locked')"))).toBe(true)
  })

  it("requires MFA re-verification when lock duration exceeds absolute MFA lifetime (e.g. 3 days)", async () => {
    const now = Date.now()
    const threeDaysMs = 3 * 24 * 3600 * 1000
    const row = {
      id: TOKEN_HASH,
      person_id: "daprs_1",
      auth_identity_id: "auth_1",
      actor_type: "customer",
      actor_id: "cus_1",
      epoch: 0,
      current_epoch: 0,
      status: "locked",
      display_name: "Deniz Öner",
      created_at: new Date(now - threeDaysMs),
      last_strong_auth_at: new Date(now - threeDaysMs),
      mfa_purpose: "full",
      mfa_platform_version: 1,
      mfa_person_version: 1,
      disabled_at: null,
      now_ms: now,
    }
    const execute = jest.fn(async (sql: string) => {
      if (sql.includes("from da_mfa_policy")) return [{ platform: 1, person: 1, mfa_activated: "true" }]
      if (sql.includes("from da_browser_session s")) return [row]
      if (sql.includes("from da_session_policy q")) return [{ ...DEFAULT_SESSION_POLICY, mfa_activated: "true" }]
      return []
    })
    const sessions = new IdentitySessions({ execute })
    const state = await sessions.lockState(TOKEN)
    expect(state?.mfa_expired).toBe(true)
    await expect(sessions.unlock(TOKEN, "auth_1")).rejects.toThrow(IdentityAccessDenied)
  })

  it("updates idle_timeout_seconds for platform staff and rejects stale version conflicts", async () => {
    const now = Date.now()
    const activeStaffSession = {
      id: TOKEN_HASH,
      person_id: "daprs_admin",
      auth_identity_id: "auth_admin",
      actor_type: "user",
      actor_id: "usr_1",
      epoch: 0,
      current_epoch: 0,
      status: "active",
      created_at: new Date(now - 60_000),
      last_activity_at: new Date(now - 10_000),
      last_strong_auth_at: new Date(now - 30_000),
      mfa_purpose: "full",
      mfa_platform_version: 1,
      mfa_person_version: 1,
      disabled_at: null,
      now_ms: now,
    }
    const execute = jest.fn(async (sql: string) => {
      if (sql.includes("from da_mfa_policy")) return [{ platform: 1, person: 1, mfa_activated: "true" }]
      if (sql.includes("from da_browser_session s")) return [activeStaffSession]
      if (sql.includes("from da_platform_staff_grant g")) return [{ id: "grant_1" }]
      if (sql.includes("from da_session_policy q")) return [{ ...DEFAULT_SESSION_POLICY, mfa_activated: "true" }]
      if (sql.includes("select version, idle_timeout_seconds")) {
        return [{ version: 2, ...DEFAULT_SESSION_POLICY }]
      }
      return []
    })
    const sessions = new IdentitySessions({ execute })
    await expect(sessions.updateSessionPolicy(TOKEN, 900, 1)).resolves.toEqual({ status: "conflict" })
    const updated = await sessions.updateSessionPolicy(TOKEN, 900, 2)
    expect(updated).toMatchObject({ status: "updated", version: 3, idle_timeout_seconds: 900 })
  })
})
