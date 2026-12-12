// #761 INT-05 seam closure: quote mutations require a fresh function
// adapter evaluated at call time; plain caller-supplied mutationActor
// objects are never accepted as authority.
import QuoteModuleService from "../service"

describe("QuoteModuleService authorization seam (INT-05, #761)", () => {
  const forgedActor = {
    organizationId: "daorg_1",
    personId: "daprs_forged",
    actorType: "user" as const,
    actorId: "usr_forged",
    role: "owner" as const,
  }

  it("refuses plain mutationActor contexts and missing adapters", async () => {
    const svc: any = new QuoteModuleService({} as any)
    await expect(
      svc.authorizeMutation_("create", "daorg_1", undefined, { mutationActor: forgedActor })
    ).rejects.toThrow("QUOTE_AUTHORIZATION_ADAPTER_NOT_IMPLEMENTED")
    await expect(
      svc.authorizeMutation_("create", "daorg_1", undefined, undefined)
    ).rejects.toThrow("QUOTE_AUTHORIZATION_ADAPTER_NOT_IMPLEMENTED")
  })

  it("delegates to a function adapter at call time", async () => {
    const svc: any = new QuoteModuleService({} as any)
    const adapter = jest.fn(async () => forgedActor)
    await expect(svc.authorizeMutation_("create", "daorg_1", adapter, {})).resolves.toEqual(forgedActor)
    expect(adapter).toHaveBeenCalledTimes(1)
  })
})
