import {
  RESERVED_SLUGS,
  isReservedOrganizationSlug,
  isValidOrganizationSlug,
  organizationSlugBase,
  organizationSlugCandidate,
} from "../organization-slug"
import { scriptOrganizationsDraftsPart2 } from "../../../../workspaces/personal/organizations/parts/part-2"

describe("organization slug derivation", () => {
  const DERIVATION_CASES: ReadonlyArray<readonly [string, string]> = [
    ["Atlas Lojistik Ltd. Şti.", "atlas-lojistik"],
    ["Kadıköy Oto Servis A.Ş.", "kadikoy-oto-servis"],
    ["İSTANBUL Işık Ticaret Limited Şirketi", "istanbul-isik-ticaret"],
    ["Çınar & Özkan Kardeşler", "cinar-ozkan-kardesler"],
    ["Store Lojistik Ltd.", "lojistik"],
    ["Store Store Lojistik Ltd.", "lojistik"],
    ["Store Store Store Lojistik", "lojistik"],
    ["Straße Transport GmbH", "strasse-transport"],
    ["Atlas Taşıma L.T.D.", "atlas-tasima"],
    ["AŞ", "sirket"],
    ["12345", "sirket"],
  ]
  it.each(DERIVATION_CASES)("derives %j -> %s", (name, expected) => {
    expect(organizationSlugBase(name)).toBe(expected)
  })

  it("truncates long names to at most 48 chars without a trailing dash", () => {
    const slug = organizationSlugBase("çok uzun bir şirket adı gerçekten çok uzun bir şirket adı daha")
    expect(slug.length).toBeLessThanOrEqual(48)
    expect(slug.endsWith("-")).toBe(false)
  })

  it("reserves platform areas and every static /organization segment", () => {
    for (const slug of ["platform", "personal", "login", "memberships", "stores", "vehicles", "store-rename-requests", "lock-screen"]) {
      expect(isReservedOrganizationSlug(slug)).toBe(true)
      expect(isValidOrganizationSlug(slug)).toBe(false)
    }
    expect(isValidOrganizationSlug("atlas-lojistik")).toBe(true)
    expect(isValidOrganizationSlug("Atlas")).toBe(false)
    expect(isValidOrganizationSlug("ab")).toBe(false)
    expect(isValidOrganizationSlug("a--b")).toBe(false)
    expect(isValidOrganizationSlug("-abc")).toBe(false)
    expect(isValidOrganizationSlug(undefined)).toBe(false)
  })

  it("de-duplicates with numeric suffixes and never issues a reserved slug", () => {
    expect(organizationSlugCandidate("atlas", new Set())).toBe("atlas")
    expect(organizationSlugCandidate("atlas", new Set(["atlas"]))).toBe("atlas-2")
    expect(organizationSlugCandidate("atlas", new Set(["atlas", "atlas-2"]))).toBe("atlas-3")
    expect(organizationSlugCandidate("atlas", new Set(["atlas-2"]))).toBe("atlas")
    expect(organizationSlugCandidate("platform", new Set())).toBe("platform-2")
    expect(organizationSlugCandidate("store-lojistik", new Set())).toBe("lojistik")
    expect(organizationSlugCandidate("store-store-lojistik", new Set())).toBe("lojistik")
    expect(organizationSlugCandidate("store-store-store-lojistik", new Set(["lojistik"]))).toBe("lojistik-2")
    const longBase = "a".repeat(60)
    const longCandidate = organizationSlugCandidate(longBase, new Set([longBase]))
    expect(longCandidate.length).toBeLessThanOrEqual(60)
    expect(longCandidate).toBe(`${"a".repeat(58)}-2`)
  })

  it("keeps suffixed candidates pattern-valid when truncation lands on a dash", () => {
    const base = `${"a".repeat(57)}-bc`
    expect(base.length).toBe(60)
    const candidate = organizationSlugCandidate(base, new Set([base]))
    expect(candidate).toBe(`${"a".repeat(57)}-2`)
    expect(candidate.length).toBeLessThanOrEqual(60)
    expect(isValidOrganizationSlug(candidate)).toBe(true)
  })

  // The personal-console client mirrors server derivation/reserved rules in a
  // shipped script string; pin the mirror so drift fails here instead of in
  // a rejected draft save.
  it("client reserved list mirrors the server reserved set", () => {
    const match = scriptOrganizationsDraftsPart2.match(/const reserved=\[([^\]]*)\]/)
    expect(match).not.toBeNull()
    const clientReserved = [...match![1].matchAll(/'([^']+)'/g)].map((m) => m[1]).sort()
    expect(clientReserved).toEqual([...RESERVED_SLUGS].sort())
  })

  it("client derivation leaves reserved names unset and matches server derivation otherwise", () => {
    const start = scriptOrganizationsDraftsPart2.indexOf("function deriveOrganizationSlug")
    const end = scriptOrganizationsDraftsPart2.indexOf("let organizationSlugCheckSeq")
    expect(start).toBeGreaterThanOrEqual(0)
    expect(end).toBeGreaterThan(start)
    const derive = new Function(
      `${scriptOrganizationsDraftsPart2.slice(start, end)};return deriveOrganizationSlug`,
    )() as (name: string) => string
    expect(derive("Admin Inc")).toBe("")
    expect(derive("Platform Limited")).toBe("")
    expect(derive("Atlas Lojistik Ltd. Şti.")).toBe(organizationSlugBase("Atlas Lojistik Ltd. Şti."))
    expect(derive("Kadıköy Oto Servis A.Ş.")).toBe(organizationSlugBase("Kadıköy Oto Servis A.Ş."))
    for (const [name, expected] of DERIVATION_CASES) {
      expect(derive(name)).toBe(isReservedOrganizationSlug(expected) ? "" : expected)
    }
    const longName = "çok uzun bir şirket adı gerçekten çok uzun bir şirket adı daha"
    expect(derive(longName)).toBe(organizationSlugBase(longName))
  })
})
