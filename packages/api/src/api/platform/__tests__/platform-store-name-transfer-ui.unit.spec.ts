import {renderPlatformConsole} from "../../../workspaces/shared/composition/console-view"
import {trustedInlineScripts} from "../../../workspaces/shared/__tests__/trusted-inline-scripts"

// Render the shipped platform console and extract its trusted inline
// scripts (same harness as memberships.unit.spec.ts), so a dropped or
// unembedded store-reviews bundle fails here instead of passing silently.
describe("B22 shipped Staff name-transfer Unicode decision guard",()=>{
  it("counts real Unicode letters and numbers after HTML template rendering",()=>{
    const script=trustedInlineScripts(renderPlatformConsole("${nonce}")).join("\n")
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
