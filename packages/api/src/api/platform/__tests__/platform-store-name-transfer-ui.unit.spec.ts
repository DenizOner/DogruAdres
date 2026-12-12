import {scriptPlatformStoreReviews} from "../../../workspaces/platform/store-reviews"

// Import the shipped script constant directly (same pattern as
// workspaces/platform/__tests__/name-transfer-client.unit.spec.ts); the
// personal-route HTML shell no longer inlines this bundle for a bare GET.
describe("B22 shipped Staff name-transfer Unicode decision guard",()=>{
  it("counts real Unicode letters and numbers after HTML template rendering",()=>{
    const script=scriptPlatformStoreReviews
    const match=script.match(/explanation\.matchAll\((\/\[[^\]]+\]\/gu)\)/)
    expect(match).not.toBeNull()
    const count=new Function("explanation",
      "return [...explanation.matchAll("+match![1]+")].length"
    ) as (text:string)=>number
    expect(count("Verified exceptional platform decision for the Store name right"))
      .toBeGreaterThanOrEqual(10)
    expect(count("Türkçe Çalışma Üzerinde İstisnai Karar 123"))
      .toBeGreaterThanOrEqual(10)
    expect(count("!@#$%^&*()_+")).toBe(0)
  })
})
