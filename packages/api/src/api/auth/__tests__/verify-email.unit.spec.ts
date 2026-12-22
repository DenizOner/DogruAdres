import { GET, POST } from "../verify-email/route"
import { createHash } from "node:crypto"
import { ContainerRegistrationKeys } from "@medusajs/framework/utils"
import { POST as NativeConfirmPOST } from "../verification/confirm/route"

describe("verify-email route unit tests", () => {
  const createMockResponse = () => {
    const res: any = {}
    res.status = jest.fn().mockReturnValue(res)
    res.json = jest.fn().mockReturnValue(res)
    res.setHeader = jest.fn().mockReturnValue(res)
    return res
  }

  const createConfirmationScope = (authService: any) => {
    const query = {
      whereRaw: jest.fn().mockReturnThis(),
      whereNull: jest.fn().mockReturnThis(),
      forUpdate: jest.fn().mockReturnThis(),
      select: jest.fn().mockResolvedValue([{ id: "authver_locked" }]),
    }
    const knex = jest.fn(() => query)
    const transactionManager = { getTransactionContext: jest.fn(() => knex) }
    const manager = {
      transaction: jest.fn(async (callback: (manager: any) => Promise<unknown>) =>
        callback(transactionManager),
      ),
    }
    const diagnosticLogger = { error: jest.fn() }
    const resolve = jest.fn((key: string) => {
      if (key === ContainerRegistrationKeys.MANAGER) return manager
      if (key === ContainerRegistrationKeys.LOGGER) return diagnosticLogger
      return authService
    })
    authService.baseRepository_ = manager
    return { scope: { resolve }, query, knex, manager, transactionManager, diagnosticLogger }
  }

  describe("GET /auth/verify-email (Safe Landing)", () => {
    it("returns 400 when token query is missing or empty", async () => {
      const req: any = { query: {}, scope: { resolve: jest.fn() } }
      const res = createMockResponse()

      await GET(req, res)

      expect(res.status).toHaveBeenCalledWith(400)
      expect(res.json).toHaveBeenCalledWith(
        expect.objectContaining({ status: "invalid" })
      )
    })

    it("returns 404 when token is not found in database", async () => {
      const mockQueryBuilder: any = {
        select: jest.fn().mockReturnThis(),
        whereRaw: jest.fn().mockReturnThis(),
        whereNull: jest.fn().mockReturnThis(),
        limit: jest.fn().mockResolvedValue([]),
      }
      const pgConnection = jest.fn().mockReturnValue(mockQueryBuilder)
      const req: any = {
        query: { token: "unknown-token-12345" },
        scope: { resolve: jest.fn().mockReturnValue(pgConnection) },
      }
      const res = createMockResponse()

      await GET(req, res)

      expect(res.status).toHaveBeenCalledWith(404)
      expect(res.json).toHaveBeenCalledWith(
        expect.objectContaining({ status: "invalid" })
      )
    })

    it("returns 200 with status pending when token is valid and active", async () => {
      const rawToken = "valid-active-token-xyz"
      const now = new Date()
      const mockRow = {
        id: "authver_test_1",
        auth_identity_id: "authid_test_1",
        entity_id: "user@example.com",
        entity_type: "email",
        verified_at: null,
        requested_at: now.toISOString(),
        // KM-13 (#780): expiry measured from the provider record, never a
        // hardcoded 15-minute assumption; no provider expiry fields means
        // the honest pending_unconfirmed_expiry shape, not a guess.
        provider_metadata: { expires_at: new Date(Date.now() + 15 * 60 * 1000).toISOString() },
      }

      const mockQueryBuilder: any = {
        select: jest.fn().mockReturnThis(),
        whereRaw: jest.fn().mockReturnThis(),
        whereNull: jest.fn().mockReturnThis(),
        limit: jest.fn().mockResolvedValue([mockRow]),
      }
      const pgConnection = jest.fn().mockReturnValue(mockQueryBuilder)
      const req: any = {
        query: { token: rawToken },
        scope: { resolve: jest.fn().mockReturnValue(pgConnection) },
      }
      const res = createMockResponse()

      await GET(req, res)

      expect(res.status).toHaveBeenCalledWith(200)
      expect(JSON.stringify(res.json.mock.calls)).not.toContain("user@example.com")
      // F1 (#780): the select list must carry provider_metadata so the
      // production query cannot silently drop the expiry evidence.
      expect(mockQueryBuilder.select).toHaveBeenCalledWith("id", "verified_at", "requested_at", "provider_metadata")
      expect(res.json).toHaveBeenCalledWith(
        expect.objectContaining({
          status: "pending",

        })
      )
    })

    it("returns 200 with status consumed when token has already been verified", async () => {
      const rawToken = "already-used-token-xyz"
      const mockRow = {
        id: "authver_test_2",
        auth_identity_id: "authid_test_2",
        entity_id: "user@example.com",
        entity_type: "email",
        verified_at: new Date().toISOString(),
        requested_at: new Date(Date.now() - 60000).toISOString(),
        provider_metadata: { expires_at: new Date(Date.now() + 15 * 60 * 1000).toISOString() },
      }

      const mockQueryBuilder: any = {
        select: jest.fn().mockReturnThis(),
        whereRaw: jest.fn().mockReturnThis(),
        whereNull: jest.fn().mockReturnThis(),
        limit: jest.fn().mockResolvedValue([mockRow]),
      }
      const pgConnection = jest.fn().mockReturnValue(mockQueryBuilder)
      const req: any = {
        query: { token: rawToken },
        scope: { resolve: jest.fn().mockReturnValue(pgConnection) },
      }
      const res = createMockResponse()

      await GET(req, res)

      // KM-13 (#780): GET never fabricates a success shape for consumed or
      // expired links and never guesses expiry without provider evidence.
      expect(res.json).toHaveBeenCalledWith(
        expect.objectContaining({
          ok: false,
          status: "consumed",

        })
      )
    })

    it("returns 410 with status expired when provider expiry is past", async () => {
      const rawToken = "expired-token-xyz"
      const past = new Date(Date.now() - 20 * 60 * 1000) // provider expiry in the past
      const mockRow = {
        id: "authver_test_3",
        auth_identity_id: "authid_test_3",
        entity_id: "user@example.com",
        entity_type: "email",
        verified_at: null,
        requested_at: past.toISOString(),
        provider_metadata: { token_hash: "deadbeef" },
      }

      const mockQueryBuilder: any = {
        select: jest.fn().mockReturnThis(),
        whereRaw: jest.fn().mockReturnThis(),
        whereNull: jest.fn().mockReturnThis(),
        limit: jest.fn().mockResolvedValue([mockRow]),
      }
      const pgConnection = jest.fn().mockReturnValue(mockQueryBuilder)
      const req: any = {
        query: { token: rawToken },
        scope: { resolve: jest.fn().mockReturnValue(pgConnection) },
      }
      const res = createMockResponse()

      await GET(req, res)

      expect(res.status).toHaveBeenCalledWith(410)
      expect(JSON.stringify(res.json.mock.calls)).not.toContain("user@example.com")
      expect(res.json).toHaveBeenCalledWith(
        expect.objectContaining({
          ok: false,
          status: "expired",

        })
      )
    })

    it("applies the provider default TTL when no absolute expiry is persisted (F1 #780)", async () => {
      const rawToken = "no-expiry-token-xyz"
      const mockRow = {
        id: "authver_test_4",
        auth_identity_id: "authid_test_4",
        entity_id: "user@example.com",
        entity_type: "email",
        verified_at: null,
        requested_at: new Date(Date.now() - 60 * 60 * 1000).toISOString(),
      }
      const mockQueryBuilder: any = {
        select: jest.fn().mockReturnThis(),
        whereRaw: jest.fn().mockReturnThis(),
        whereNull: jest.fn().mockReturnThis(),
        limit: jest.fn().mockResolvedValue([mockRow]),
      }
      const pgConnection = jest.fn().mockReturnValue(mockQueryBuilder)
      const req: any = {
        query: { token: rawToken },
        scope: { resolve: jest.fn().mockReturnValue(pgConnection) },
      }
      const res = createMockResponse()
      await GET(req, res)
      expect(res.status).toHaveBeenCalledWith(410)
      expect(res.json).toHaveBeenCalledWith(
        expect.objectContaining({ ok: false, status: "expired" })
      )
    })
  })

  describe("POST /auth/verify-email (Explicit Action)", () => {
    it("returns 400 when body does not have valid token", async () => {
      const req: any = { body: {}, scope: { resolve: jest.fn() } }
      const res = createMockResponse()

      await POST(req, res)

      expect(res.status).toHaveBeenCalledWith(400)
      expect(res.json).toHaveBeenCalledWith(
        expect.objectContaining({ status: "invalid" })
      )
    })

    it("confirms verification and returns 200 with status confirmed", async () => {
      const mockAuthService = {
        confirmAuthVerification: jest.fn().mockResolvedValue({
          id: "authver_test_confirmed",
          entity_id: "user@example.com",
          verified_at: new Date().toISOString(),
        }),
      }

      const confirmation = createConfirmationScope(mockAuthService)
      const req: any = {
        body: { token: "token-to-confirm-123" },
        scope: confirmation.scope,
      }
      const res = createMockResponse()

      await POST(req, res)

      expect(confirmation.knex).toHaveBeenCalledWith("auth_verification")
      expect(confirmation.query.whereRaw).toHaveBeenCalledWith(
        "provider_metadata->>'token_hash' = ?",
        [createHash("sha256").update("token-to-confirm-123").digest("hex")],
      )
      expect(confirmation.query.whereNull).toHaveBeenCalledWith("deleted_at")
      expect(confirmation.query.forUpdate).toHaveBeenCalledTimes(1)
      expect(mockAuthService.confirmAuthVerification).toHaveBeenCalledWith({
        code: "token-to-confirm-123",
        code_provider: "token",
      }, { transactionManager: confirmation.transactionManager })
      expect(res.status).toHaveBeenCalledWith(200)
      expect(JSON.stringify(res.json.mock.calls)).not.toContain("user@example.com")
      expect(res.json).toHaveBeenCalledWith(
        expect.objectContaining({
          ok: true,
          status: "confirmed",

        })
      )
    })

    it("returns 410 when token has expired", async () => {
      const mockAuthService = {
        confirmAuthVerification: jest.fn().mockRejectedValue(new Error("Verification code has expired")),
      }

      const req: any = {
        body: { token: "expired-token-123" },
        scope: createConfirmationScope(mockAuthService).scope,
      }
      const res = createMockResponse()

      await POST(req, res)

      expect(res.status).toHaveBeenCalledWith(410)
      expect(res.json).toHaveBeenCalledWith(
        expect.objectContaining({
          ok: false,
          status: "expired",
        })
      )
    })

    it("returns 409 when token is invalid or already used", async () => {
      const mockAuthService = {
        confirmAuthVerification: jest.fn().mockRejectedValue(new Error("Verification code is invalid or already used")),
      }

      const req: any = {
        body: { token: "already-used-token-123" },
        scope: createConfirmationScope(mockAuthService).scope,
      }
      const res = createMockResponse()

      await POST(req, res)

      expect(res.status).toHaveBeenCalledWith(409)
      expect(res.json).toHaveBeenCalledWith(
        expect.objectContaining({
          ok: false,
          status: "consumed",
        })
      )
    })
  })

  describe("POST /auth/verification/confirm (Native compatibility)", () => {
    it("serializes the native public endpoint and retains its response contract", async () => {
      const mockAuthService = {
        confirmAuthVerification: jest.fn().mockResolvedValue({
          id: "authver_native_confirmed",
          entity_id: "native@example.invalid",
          entity_type: "email",
          code_provider: "token",
          verified_at: new Date().toISOString(),
        }),
      }
      const confirmation = createConfirmationScope(mockAuthService)
      const req: any = {
        body: { code: "native-confirm-token" },
        auth_context: { auth_identity_id: "authid_native" },
        scope: confirmation.scope,
      }
      const res = createMockResponse()
      await NativeConfirmPOST(req, res)
      expect(confirmation.knex).toHaveBeenCalledWith("auth_verification")
      expect(confirmation.query.whereRaw).toHaveBeenCalledWith(
        "provider_metadata->>'token_hash' = ?",
        [createHash("sha256").update("native-confirm-token").digest("hex")],
      )
      expect(confirmation.query.forUpdate).toHaveBeenCalledTimes(1)
      expect(mockAuthService.confirmAuthVerification).toHaveBeenCalledWith({
        auth_identity_id: "authid_native",
        code: "native-confirm-token",
        code_provider: "token",
      }, { transactionManager: confirmation.transactionManager })
      expect(res.status).toHaveBeenCalledWith(200)
      expect(res.json).toHaveBeenCalledWith(expect.objectContaining({
        entity_id: "native@example.invalid",
        entity_type: "email",
        code_provider: "token",
      }))
      expect(res.setHeader).toHaveBeenCalledWith("Cache-Control", expect.stringContaining("no-store"))
      expect(res.setHeader).toHaveBeenCalledWith("Referrer-Policy", "no-referrer")
    })

    it("rejects malformed native confirmation payloads", async () => {
      const req: any = { body: { code: "" }, scope: { resolve: jest.fn() } }
      const res = createMockResponse()
      await NativeConfirmPOST(req, res)
      expect(res.status).toHaveBeenCalledWith(400)
      expect(res.json).toHaveBeenCalledWith({ message: "A valid verification code is required" })
    })


    it("fails closed with a generic HTTP 400 when the provider throws a non-Error value", async () => {
      const authService = {
        confirmAuthVerification: jest.fn().mockRejectedValue({
          name: "provider@example.invalid",
          code: "private-provider-code",
        }),
      }
      const confirmation = createConfirmationScope(authService)
      const req: any = {
        body: { code: "non-error-provider-value", code_provider: "token" },
        scope: confirmation.scope,
      }
      const res = createMockResponse()

      await NativeConfirmPOST(req, res)

      expect(res.status).toHaveBeenCalledWith(400)
      expect(res.json).toHaveBeenCalledWith({ message: "Verification could not be completed" })
      const diagnostic = String(confirmation.diagnosticLogger.error.mock.calls[0]?.[0] ?? "")
      expect(diagnostic).toContain('"name":"Error"')
      expect(diagnostic).not.toContain("provider@example.invalid")
      expect(diagnostic).not.toContain("private-provider-code")
    })

    it("maps an expired native token to HTTP 410", async () => {
      const authService = {
        confirmAuthVerification: jest.fn().mockRejectedValue(new Error("Verification token expired")),
      }
      const confirmation = createConfirmationScope(authService)
      const req: any = {
        body: { code: "expired-native-token", code_provider: "token" },
        scope: confirmation.scope,
      }
      const res = createMockResponse()
      await NativeConfirmPOST(req, res)
      expect(res.status).toHaveBeenCalledWith(410)
      expect(res.json).toHaveBeenCalledWith({ message: "Verification code has expired" })
    })

    it("returns a generic HTTP 400 for unknown native confirmation failures", async () => {
      const privateFailure = Object.assign(new Error("private provider failure"), {
        name: "alice@example.invalid",
        code: "secret-token-value",
      })
      const authService = {
        confirmAuthVerification: jest.fn().mockRejectedValue(privateFailure),
      }
      const confirmation = createConfirmationScope(authService)
      const req: any = {
        body: { code: "unknown-error-native-token", code_provider: "token" },
        scope: confirmation.scope,
      }
      const res = createMockResponse()
      await NativeConfirmPOST(req, res)
      expect(res.status).toHaveBeenCalledWith(400)
      expect(res.json).toHaveBeenCalledWith({ message: "Verification could not be completed" })
      expect(JSON.stringify(res.json.mock.calls)).not.toContain("private provider failure")
      expect(confirmation.diagnosticLogger.error).toHaveBeenCalledWith(
        expect.stringContaining('"stage":"native_auth_confirmation"'),
      )
      const diagnostic = String(confirmation.diagnosticLogger.error.mock.calls[0][0])
      expect(diagnostic).toContain('"name":"Error"')
      expect(diagnostic).not.toContain('"code"')
      expect(diagnostic).not.toContain("alice@example.invalid")
      expect(diagnostic).not.toContain("secret-token-value")
      expect(diagnostic).not.toContain("private provider failure")
      expect(confirmation.diagnosticLogger.error.mock.calls[0][0]).toContain('"name":"Error"')
      expect(JSON.stringify(confirmation.diagnosticLogger.error.mock.calls)).not.toContain("private provider failure")
    })

    it("maps a consumed native token to HTTP 409", async () => {
      const mockAuthService = {
        confirmAuthVerification: jest.fn().mockRejectedValue(
          new Error("Verification code is invalid or already used"),
        ),
      }
      const confirmation = createConfirmationScope(mockAuthService)
      const req: any = {
        body: { code: "already-used-native-token", code_provider: "token" },
        scope: confirmation.scope,
      }
      const res = createMockResponse()
      await NativeConfirmPOST(req, res)
      expect(res.status).toHaveBeenCalledWith(409)
      expect(res.json).toHaveBeenCalledWith({ message: "Verification code is invalid or already used" })
    })
  })
})
