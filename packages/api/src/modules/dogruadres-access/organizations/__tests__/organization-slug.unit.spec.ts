import {
  isReservedOrganizationSlug,
  isValidOrganizationSlug,
  organizationSlugBase,
  organizationSlugCandidate,
} from "../organization-slug"

describe("organization slug derivation", () => {
  it.each([
    ["Atlas Lojistik Ltd. Şti.", "atlas-lojistik"],
    ["Kadıköy Oto Servis A.Ş.", "kadikoy-oto-servis"],
    ["İSTANBUL Işık Ticaret Limited Şirketi", "istanbul-isik-ticaret"],
    ["Çınar & Özkan Kardeşler", "cinar-ozkan-kardesler"],
    ["Store Lojistik Ltd.", "lojistik"],
    ["Store Store Lojistik Ltd.", "lojistik"],
    ["Store Store Store Lojistik", "lojistik"],
    ["Straße Transport GmbH", "strasse-transport"],
    ["AŞ", "sirket"],
    ["12345", "sirket"],
  ])("derives %j -> %s", (name, expected) => {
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
})
