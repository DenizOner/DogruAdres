import { toMikroORMEntity } from "@medusajs/framework/utils"
import { AppearancePreferencesOperations, DEFAULT_APPEARANCE } from "../platform/appearance-preferences"
import { IdentityAccessDenied, IdentitySessions } from "../sessions/identity-session"
import DogruAdresAccessModuleService from "../service"
import { PersonAppearance } from "../models/person-appearance"
import { requireRegisteredModel } from "../models"

const TOKEN = "a".repeat(43)
const session = { id: "session_appearance", person_id: "daprs_appearance", auth_identity_id: "auth_appearance" }
const context = (db: any) => ({ transactionManager: db } as any)

describe("KM-20 appearance preference operations", () => {
  afterEach(() => jest.restoreAllMocks())

  it("fails fast only for missing Medusa model exports and accepts model definition objects", () => {
    const definition = { modelName: "da_person_appearance" }
    expect(requireRegisteredModel("PersonAppearance", definition)).toBe(definition)
    expect(() => requireRegisteredModel("PersonAppearance", null)).toThrow(
      "DOGRUADRES_MODEL_REGISTRATION_INVALID:PersonAppearance",
    )
    expect(() => requireRegisteredModel("PersonAppearance", undefined)).toThrow(
      "DOGRUADRES_MODEL_REGISTRATION_INVALID:PersonAppearance",
    )
  })

  it("fails closed on an absent session without querying the preference table", async () => {
    jest.spyOn(IdentitySessions.prototype, "current").mockResolvedValue(null as any)
    jest.spyOn(IdentitySessions.prototype, "currentWithPersonLock").mockResolvedValue(null as any)
    const db = { execute: jest.fn() }
    const ops = new AppearancePreferencesOperations({} as any)
    await expect(ops.personalAppearance(TOKEN, context(db))).resolves.toBeNull()
    await expect(ops.personalSaveAppearance(TOKEN, { theme_mode: "dark" }, context(db))).resolves.toBeNull()
    expect(db.execute).not.toHaveBeenCalled()
  })

  it("returns defaults when the row is absent or cardinality is ambiguous", async () => {
    jest.spyOn(IdentitySessions.prototype, "current").mockResolvedValue(session as any)
    const db = { execute: jest.fn().mockResolvedValue([]) }
    const ops = new AppearancePreferencesOperations({} as any)
    await expect(ops.personalAppearance(TOKEN, context(db))).resolves.toEqual(DEFAULT_APPEARANCE)
    db.execute.mockResolvedValueOnce([{ ui_locale: "en" }, { ui_locale: "ar" }])
    await expect(ops.personalAppearance(TOKEN, context(db))).resolves.toEqual(DEFAULT_APPEARANCE)
  })

  it("normalizes stored values, including case-folding a valid country code", async () => {
    jest.spyOn(IdentitySessions.prototype, "current").mockResolvedValue(session as any)
    const db = { execute: jest.fn().mockResolvedValue([{ ui_locale: "ar", display_currency: "EUR", navigation_country: "de", theme_mode: "dark" }]) }
    const ops = new AppearancePreferencesOperations({} as any)
    await expect(ops.personalAppearance(TOKEN, context(db))).resolves.toEqual({ ui_locale: "ar", display_currency: "EUR", navigation_country: "DE", theme_mode: "dark" })
  })

  it("falls back safely for invalid persisted locale, currency, country and theme values", async () => {
    jest.spyOn(IdentitySessions.prototype, "current").mockResolvedValue(session as any)
    const db = { execute: jest.fn().mockResolvedValue([{ ui_locale: "xx", display_currency: "GBP", navigation_country: "USA", theme_mode: "automatic" }]) }
    const ops = new AppearancePreferencesOperations({} as any)
    await expect(ops.personalAppearance(TOKEN, context(db))).resolves.toEqual(DEFAULT_APPEARANCE)
  })

  it("falls back when a stored navigation country is not a string", async () => {
    jest.spyOn(IdentitySessions.prototype, "current").mockResolvedValue(session as any)
    const db = { execute: jest.fn().mockResolvedValue([{ ui_locale: "tr", display_currency: "TRY", navigation_country: 42, theme_mode: "system" }]) }
    const ops = new AppearancePreferencesOperations({} as any)
    await expect(ops.personalAppearance(TOKEN, context(db))).resolves.toEqual(DEFAULT_APPEARANCE)
  })

  it("persists a partial field patch with explicit presence flags and preserves omitted columns", async () => {
    jest.spyOn(IdentitySessions.prototype, "currentWithPersonLock").mockResolvedValue(session as any)
    const db = { execute: jest.fn().mockResolvedValue([{ ui_locale: "tr", display_currency: "TRY", navigation_country: "TR", theme_mode: "dark", version: 2 }]) }
    const ops = new AppearancePreferencesOperations({} as any)
    await expect(ops.personalSaveAppearance(TOKEN, { theme_mode: "dark" }, context(db))).resolves.toEqual({ ui_locale: "tr", display_currency: "TRY", navigation_country: "TR", theme_mode: "dark" })
    expect(db.execute).toHaveBeenCalledWith(expect.stringContaining("on conflict (person_id) do update"), [
      "daprs_appearance", null, null, null, "dark",
      false, false, false, true,
      false, false, false, true,
    ])
  })

  it("binds null for an omitted theme field in a currency-only patch", async () => {
    jest.spyOn(IdentitySessions.prototype, "currentWithPersonLock").mockResolvedValue(session as any)
    const db = { execute: jest.fn().mockResolvedValue([{
      ui_locale: "tr",
      display_currency: "EUR",
      navigation_country: "TR",
      theme_mode: "system",
      version: 2,
    }]) }
    const ops = new AppearancePreferencesOperations({} as any)

    await expect(ops.personalSaveAppearance(TOKEN, { display_currency: "EUR" }, context(db))).resolves.toEqual({
      ui_locale: "tr",
      display_currency: "EUR",
      navigation_country: "TR",
      theme_mode: "system",
    })
    expect(db.execute).toHaveBeenCalledWith(expect.stringContaining("on conflict (person_id) do update"), [
      "daprs_appearance", null, "EUR", null, null,
      false, true, false, false,
      false, true, false, false,
    ])
  })

  it("fails closed if the atomic appearance upsert returns multiple rows", async () => {
    const lockSpy = jest.spyOn(IdentitySessions.prototype, "currentWithPersonLock").mockResolvedValue(session as any)
    const currentSpy = jest.spyOn(IdentitySessions.prototype, "current")
    const db = { execute: jest.fn().mockResolvedValue([
      { ui_locale: "tr", display_currency: "TRY", navigation_country: "TR", theme_mode: "dark" },
      { ui_locale: "en", display_currency: "EUR", navigation_country: "DE", theme_mode: "light" },
    ]) }
    const ops = new AppearancePreferencesOperations({} as any)

    await expect(ops.personalSaveAppearance(TOKEN, { theme_mode: "dark" }, context(db)))
      .rejects.toBeInstanceOf(IdentityAccessDenied)
    expect(db.execute).toHaveBeenCalledTimes(1)
    expect(db.execute.mock.calls[0][0]).toContain("on conflict (person_id) do update")
    expect(lockSpy).toHaveBeenCalledWith(TOKEN, false, true)
    expect(currentSpy).not.toHaveBeenCalled()
  })

  it("normalizes a supplied mixed-case country before the atomic upsert", async () => {
    jest.spyOn(IdentitySessions.prototype, "currentWithPersonLock").mockResolvedValue(session as any)
    const db = { execute: jest.fn().mockResolvedValue([{
      ui_locale: "tr",
      display_currency: "TRY",
      navigation_country: "DE",
      theme_mode: "system",
      version: 2,
    }]) }
    const ops = new AppearancePreferencesOperations({} as any)

    await expect(ops.personalSaveAppearance(TOKEN, { navigation_country: " de " }, context(db))).resolves.toEqual({
      ui_locale: "tr",
      display_currency: "TRY",
      navigation_country: "DE",
      theme_mode: "system",
    })
    expect(db.execute).toHaveBeenCalledWith(expect.stringContaining("on conflict (person_id) do update"), [
      "daprs_appearance", null, null, "DE", null,
      false, false, true, false,
      false, false, true, false,
    ])
  })

  it("normalizes invalid save input to safe defaults before persisting", async () => {
    jest.spyOn(IdentitySessions.prototype, "currentWithPersonLock").mockResolvedValue(session as any)
    const db = { execute: jest.fn().mockResolvedValue([{ ui_locale: "xx", display_currency: "GBP", navigation_country: "USA", theme_mode: "automatic" }]) }
    const ops = new AppearancePreferencesOperations({} as any)
    await expect(ops.personalSaveAppearance(TOKEN, {
      ui_locale: "xx", display_currency: "GBP", navigation_country: "USA", theme_mode: "automatic",
    } as any, context(db))).resolves.toEqual(DEFAULT_APPEARANCE)
    expect(db.execute).toHaveBeenCalledWith(expect.stringContaining("on conflict (person_id) do update"), [
      "daprs_appearance", "tr", "TRY", "TR", "system",
      true, true, true, true,
      true, true, true, true,
    ])
  })

  it("uses Person-first session locking before the appearance upsert", async () => {
    const lockSpy = jest.spyOn(IdentitySessions.prototype, "currentWithPersonLock").mockResolvedValue(session as any)
    const currentSpy = jest.spyOn(IdentitySessions.prototype, "current")
    const db = { execute: jest.fn().mockResolvedValue([{ ui_locale: "tr", display_currency: "TRY", navigation_country: "TR", theme_mode: "dark", version: 2 }]) }
    const ops = new AppearancePreferencesOperations({} as any)

    await expect(ops.personalSaveAppearance(TOKEN, { theme_mode: "dark" }, context(db)))
      .resolves.toEqual({ ...DEFAULT_APPEARANCE, theme_mode: "dark" })

    expect(lockSpy).toHaveBeenCalledWith(TOKEN, false, true)
    expect(currentSpy).not.toHaveBeenCalled()
    expect(db.execute).toHaveBeenCalledTimes(1)
  })

  it("rejects a missing transaction manager before save SQL", async () => {
    const ops = new AppearancePreferencesOperations({} as any)
    await expect(ops.personalSaveAppearance(TOKEN, { theme_mode: "dark" }, {} as any)).rejects.toBeInstanceOf(IdentityAccessDenied)
    await expect(ops.personalSaveAppearance(TOKEN, { theme_mode: "dark" }, undefined)).rejects.toBeInstanceOf(IdentityAccessDenied)
  })

  it("treats an unchanged patch as a read-only no-op without incrementing version", async () => {
    jest.spyOn(IdentitySessions.prototype, "currentWithPersonLock").mockResolvedValue(session as any)
    const current = { ui_locale: "tr", display_currency: "TRY", navigation_country: "TR", theme_mode: "dark" }
    const db = {
      execute: jest.fn()
        .mockResolvedValueOnce([]) // ON CONFLICT ... WHERE is unchanged; RETURNING is empty.
        .mockResolvedValueOnce([current]), // Read the existing canonical row.
    }
    const ops = new AppearancePreferencesOperations({} as any)
    await expect(ops.personalSaveAppearance(TOKEN, { theme_mode: "dark" }, context(db))).resolves.toEqual(current)
    expect(db.execute).toHaveBeenCalledTimes(2)
    expect(db.execute.mock.calls[0][0]).toContain("on conflict (person_id) do update")
    expect(db.execute.mock.calls[1][0]).toContain("from da_person_appearance")
    expect(db.execute.mock.calls[0][1]).toEqual([
      "daprs_appearance", null, null, null, "dark",
      false, false, false, true,
      false, false, false, true,
    ])
  })

  it("treats an empty patch as a read-only no-op", async () => {
    jest.spyOn(IdentitySessions.prototype, "currentWithPersonLock").mockResolvedValue(session as any)
    const db = { execute: jest.fn().mockResolvedValue([]) }
    const ops = new AppearancePreferencesOperations({} as any)
    await expect(ops.personalSaveAppearance(TOKEN, {}, context(db))).resolves.toEqual(DEFAULT_APPEARANCE)
    expect(db.execute).toHaveBeenCalledTimes(1)
    expect(db.execute.mock.calls[0][0]).toContain("from da_person_appearance")
  })

  it("rejects a missing transaction manager before running preference SQL", async () => {
    const ops = new AppearancePreferencesOperations({} as any)
    await expect(ops.personalAppearance(TOKEN, {} as any)).rejects.toBeInstanceOf(IdentityAccessDenied)
    await expect(ops.personalAppearance(TOKEN, undefined)).rejects.toBeInstanceOf(IdentityAccessDenied)
  })
})

describe("KM-20 access-service appearance wiring", () => {
  it("constructs the dedicated operations object from the concrete service factory", () => {
    const service: any = Object.create(DogruAdresAccessModuleService.prototype)
    expect(service.appearance_()).toBeInstanceOf(AppearancePreferencesOperations)
  })

  it("delegates both session-scoped methods to the dedicated operations object", async () => {
    const service: any = Object.create(DogruAdresAccessModuleService.prototype)
    const operations = {
      personalAppearance: jest.fn().mockResolvedValue({ ...DEFAULT_APPEARANCE }),
      personalSaveAppearance: jest.fn().mockResolvedValue({ ...DEFAULT_APPEARANCE, theme_mode: "dark" }),
    }
    service.appearance_ = () => operations
    const ctx = context({ execute: jest.fn() })
    await expect(service.personalAppearance(TOKEN, ctx)).resolves.toEqual(DEFAULT_APPEARANCE)
    await expect(service.personalSaveAppearance(TOKEN, { ...DEFAULT_APPEARANCE, theme_mode: "dark" }, ctx)).resolves.toEqual({ ...DEFAULT_APPEARANCE, theme_mode: "dark" })
    expect(operations.personalAppearance).toHaveBeenCalledWith(TOKEN, ctx)
    expect(operations.personalSaveAppearance).toHaveBeenCalledWith(TOKEN, { ...DEFAULT_APPEARANCE, theme_mode: "dark" }, ctx)
  })

  it("defaults missing context argument to an empty object on both service wrappers", async () => {
    const service: any = Object.create(DogruAdresAccessModuleService.prototype)
    const operations = {
      personalAppearance: jest.fn().mockResolvedValue(null),
      personalSaveAppearance: jest.fn().mockResolvedValue(null),
    }
    service.appearance_ = () => operations
    await expect(service.personalAppearance(TOKEN)).resolves.toBeNull()
    await expect(service.personalSaveAppearance(TOKEN, {})).resolves.toBeNull()
    expect(operations.personalAppearance).toHaveBeenCalledWith(TOKEN, {})
    expect(operations.personalSaveAppearance).toHaveBeenCalledWith(TOKEN, {}, {})
  })
})

describe("KM-20 model and public service execution", () => {
  afterEach(() => jest.restoreAllMocks())

  it("loads the canonical PersonAppearance Medusa model definition", () => {
    expect(PersonAppearance).toBeTruthy()
    expect(PersonAppearance).toBeDefined()
  })

  it("materializes the lazy Person belongsTo relation through Medusa's DML entity builder", () => {
    const entity = toMikroORMEntity(PersonAppearance)
    expect(entity).toBeDefined()
    expect(entity.name).toBe("DaPersonAppearance")
  })

  it("executes the concrete service factory and both session-scoped preference operations", async () => {
    jest.spyOn(IdentitySessions.prototype, "current").mockResolvedValue(session as any)
    jest.spyOn(IdentitySessions.prototype, "currentWithPersonLock").mockResolvedValue(session as any)
    const db = {
      execute: jest.fn()
        .mockResolvedValueOnce([{ ui_locale: "tr", display_currency: "TRY", navigation_country: "TR", theme_mode: "system" }])
        .mockResolvedValueOnce([{ ui_locale: "en", display_currency: "EUR", navigation_country: "DE", theme_mode: "dark" }]),
    }
    const service: any = Object.create(DogruAdresAccessModuleService.prototype)
    await expect(service.personalAppearance(TOKEN, context(db))).resolves.toEqual(DEFAULT_APPEARANCE)
    await expect(service.personalSaveAppearance(TOKEN, {
      ui_locale: "en", display_currency: "EUR", navigation_country: "de", theme_mode: "dark",
    }, context(db))).resolves.toEqual({
      ui_locale: "en", display_currency: "EUR", navigation_country: "DE", theme_mode: "dark",
    })
    expect(db.execute).toHaveBeenCalledTimes(2)
    expect(db.execute.mock.calls[0][0]).toContain("from da_person_appearance")
    expect(db.execute.mock.calls[1][0]).toContain("insert into da_person_appearance")
  })

  it("returns null when session is missing and normalizes existing row or throws on failed upsert", async () => {
    const db: any = {
      execute: jest.fn(async (sql: string) => {
        if (sql.includes("from da_person_session")) return []
        if (sql.includes("from da_person_appearance")) {
          return [{ ui_locale: "ar", display_currency: "USD", navigation_country: "tr", theme_mode: "light" }]
        }
        return []
      }),
    }
    const service: any = Object.create(DogruAdresAccessModuleService.prototype)
    const readSpy = jest.spyOn(IdentitySessions.prototype, "current")
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(session as any)
    const writeSpy = jest.spyOn(IdentitySessions.prototype, "currentWithPersonLock")
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(session as any)
    await expect(service.personalAppearance(TOKEN, context(db))).resolves.toBeNull()
    await expect(service.personalSaveAppearance(TOKEN, {}, context(db))).resolves.toBeNull()

    db.execute = jest.fn(async (sql: string) => {
      if (sql.includes("from da_person_session")) {
        return [{
          id: "dasess_1", person_id: "daprs_1", auth_actor_id: "auth_1",
          person_status: "active", person_locked_until: null, person_deleted_at: null,
          mfa_verified: false, selected_organization_id: null,
          idle_expires_at: new Date(Date.now() + 60_000).toISOString(),
          absolute_expires_at: new Date(Date.now() + 60_000).toISOString(),
        }]
      }
      if (sql.includes("from da_person_appearance")) {
        return [{ ui_locale: "ar", display_currency: "USD", navigation_country: "tr", theme_mode: "light" }]
      }
      return []
    })

    await expect(service.personalAppearance(TOKEN, context(db))).resolves.toEqual({
      ui_locale: "ar", display_currency: "USD", navigation_country: "TR", theme_mode: "light",
    })
    await expect(service.personalSaveAppearance(TOKEN, {}, context(db))).resolves.toEqual({
      ui_locale: "ar", display_currency: "USD", navigation_country: "TR", theme_mode: "light",
    })
    readSpy.mockRestore()
    writeSpy.mockRestore()
  })

  it("Access.personalSaveAppearance delegates to appearance_().personalSaveAppearance()", async () => {
    const service: any = Object.create(DogruAdresAccessModuleService.prototype)
    const mockOps = { personalSaveAppearance: jest.fn().mockResolvedValue(DEFAULT_APPEARANCE) }
    jest.spyOn(service, "appearance_").mockReturnValue(mockOps)

    const result = await service.personalSaveAppearance(TOKEN, { theme_mode: "dark" }, context({ execute: jest.fn() }))

    expect(result).toEqual(DEFAULT_APPEARANCE)
    expect(mockOps.personalSaveAppearance).toHaveBeenCalledWith(TOKEN, { theme_mode: "dark" }, expect.anything())
  })

  it("executes the exact public save method descriptor with Person-first session locking", async () => {
    const lockSpy = jest.spyOn(IdentitySessions.prototype, "currentWithPersonLock").mockResolvedValue(session as any)
    const currentSpy = jest.spyOn(IdentitySessions.prototype, "current")
    const db = {
      execute: jest.fn().mockResolvedValue([{
        ui_locale: "tr",
        display_currency: "TRY",
        navigation_country: "TR",
        theme_mode: "dark",
        version: 2,
      }]),
    }
    const service: any = Object.create(DogruAdresAccessModuleService.prototype)
    const descriptor = Object.getOwnPropertyDescriptor(
      DogruAdresAccessModuleService.prototype,
      "personalSaveAppearance",
    )
    expect(descriptor?.value).toEqual(expect.any(Function))

    const result = await Reflect.apply(descriptor!.value, service, [
      TOKEN,
      { theme_mode: "dark" },
      context(db),
    ])

    expect(result).toEqual({ ...DEFAULT_APPEARANCE, theme_mode: "dark" })
    expect(db.execute).toHaveBeenCalledTimes(1)
    expect(db.execute.mock.calls[0][0]).toContain("on conflict (person_id) do update")
  })

  it("personalAppearance default ctx is used when omitted", async () => {
    const ops = new AppearancePreferencesOperations({} as any)
    await expect(ops.personalAppearance(TOKEN)).rejects.toBeInstanceOf(IdentityAccessDenied)
  })

  it("personalSaveAppearance default ctx is used when omitted", async () => {
    const ops = new AppearancePreferencesOperations({} as any)
    await expect(ops.personalSaveAppearance(TOKEN, { theme_mode: "dark" })).rejects.toBeInstanceOf(IdentityAccessDenied)
  })

  it("service personalAppearance default context is injected by decorator", async () => {
    const service: any = Object.create(DogruAdresAccessModuleService.prototype)
    service.baseRepository_ = { transaction: async (fn: any) => fn({ execute: async () => [] }) }
    service.appearance_ = () => ({ personalAppearance: jest.fn().mockResolvedValue(DEFAULT_APPEARANCE) })
    const result = await service.personalAppearance(TOKEN)
    expect(result).toEqual(DEFAULT_APPEARANCE)
  })

  it("service personalSaveAppearance default context is injected by decorator", async () => {
    const service: any = Object.create(DogruAdresAccessModuleService.prototype)
    service.baseRepository_ = { transaction: async (fn: any) => fn({ execute: async () => [] }) }
    service.appearance_ = () => ({ personalSaveAppearance: jest.fn().mockResolvedValue(DEFAULT_APPEARANCE) })
    const result = await service.personalSaveAppearance(TOKEN, { theme_mode: "dark" })
    expect(result).toEqual(DEFAULT_APPEARANCE)
  })
})
