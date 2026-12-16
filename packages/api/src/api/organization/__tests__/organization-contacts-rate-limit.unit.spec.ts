import { contactsRateAllow, resetContactsRateLimitForTests } from "../contacts/rate-limit"

describe("organization contacts rate limiter (F4, #770)", () => {
  beforeEach(() => resetContactsRateLimitForTests())

  it("allows up to the window limit then fails closed", () => {
    const t = 1_700_000_040_000
    expect(contactsRateAllow("list:daorg_1:daprs_1", 3, t)).toBe(true)
    expect(contactsRateAllow("list:daorg_1:daprs_1", 3, t)).toBe(true)
    expect(contactsRateAllow("list:daorg_1:daprs_1", 3, t)).toBe(true)
    expect(contactsRateAllow("list:daorg_1:daprs_1", 3, t)).toBe(false)
  })

  it("keys are independent per organization+person and window rolls over", () => {
    const t = 1_700_000_040_000
    expect(contactsRateAllow("list:daorg_1:daprs_1", 1, t)).toBe(true)
    expect(contactsRateAllow("list:daorg_1:daprs_1", 1, t)).toBe(false)
    expect(contactsRateAllow("list:daorg_2:daprs_1", 1, t)).toBe(true)
    expect(contactsRateAllow("import:daorg_1:daprs_1", 1, t)).toBe(true)
    expect(contactsRateAllow("list:daorg_1:daprs_1", 1, t + 60_000)).toBe(true)
  })
})
