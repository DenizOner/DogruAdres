import { describe, it, expect } from '../../../../../quality/testing/bun-test.mjs'
import en from "../en.json"
import tr from "../tr.json"

type LocaleTree = Record<string, unknown>

function flattenLeafPaths(value: unknown, prefix = ""): string[] {
  if (!value || typeof value !== "object" || Array.isArray(value)) return [prefix]
  return Object.entries(value as LocaleTree).flatMap(([key, child]) =>
    flattenLeafPaths(child, prefix ? prefix + "." + key : key),
  )
}

function flattenLeafValues(value: unknown, prefix = ""): Array<{ path: string; value: unknown }> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return [{ path: prefix, value }]
  return Object.entries(value as LocaleTree).flatMap(([key, child]) =>
    flattenLeafValues(child, prefix ? prefix + "." + key : key),
  )
}

describe("Vendor EN/TR locale resource contract", () => {
  it("keeps exactly the same translation leaf keys in English and Turkish", () => {
    expect(flattenLeafPaths(en).sort()).toEqual(flattenLeafPaths(tr).sort())
  })

  it("requires every English and Turkish leaf to be a non-empty string", () => {
    for (const locale of [en, tr]) {
      for (const leaf of flattenLeafValues(locale)) {
        expect(typeof leaf.value, leaf.path).toBe("string")
        expect(String(leaf.value).trim().length, leaf.path).toBeGreaterThan(0)
      }
    }
  })
})
