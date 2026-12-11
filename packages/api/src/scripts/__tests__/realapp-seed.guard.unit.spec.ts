import { assertRealappSeedEnvironment } from "../realapp-seed-guard"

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
