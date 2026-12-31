import { describe, it, expect, mock, beforeAll } from '../../../../../../../quality/testing/bun-test.mjs'
import React from "react"

const activeLocale = "tr"

mock.module("next/image", () => ({
  default: ({ src, alt, ...props }: Record<string, unknown>) =>
    React.createElement("img", { src: String(src), alt: String(alt), ...props }),
}))

mock.module("next/headers", () => ({
  headers: async () => ({
    get: (name: string) =>
      name === "host" ? "store.example.invalid" :
      name === "x-forwarded-proto" ? "https" : null,
  }),
}))

mock.module("next/script", () => ({
  default: ({ id, type, dangerouslySetInnerHTML }: Record<string, unknown>) =>
    React.createElement("script", { id, type, dangerouslySetInnerHTML }),
}))

mock.module("@/lib/data/regions", () => ({
  listRegions: async () => [],
}))

// Brand/SEO metadata page imports are exercised through their real production
// generateMetadata functions. The data and visual component boundaries are
// deterministic so tests prove the returned metadata, not an API or UI mock.
mock.module("@/lib/data/categories", () => ({
  getCategoryByHandle: async (handle: string) => ({
    id: "category-id",
    handle,
    name: "Approved Parts",
  }),
  collectCategorySubtreeIds: () => ["category-id"],
}))

mock.module("@/lib/data/products", () => ({
  listProducts: async () => ({ response: { products: [] } }),
}))

mock.module("@/lib/data/collections", () => ({
  getCollectionByHandle: async (handle: string) => ({
    id: "collection-id",
    handle,
    title: "Approved Collection",
  }),
}))

mock.module("@/lib/data/seller", () => ({
  getSellerByHandle: async (handle: string) => ({
    id: "seller-id",
    handle,
    name: "Approved Seller",
  }),
}))

mock.module("@/lib/data/customer", () => ({
  retrieveCustomer: async () => null,
}))

mock.module("@/components/organisms/ProductListingSkeleton/ProductListingSkeleton", () => ({
  ProductListingSkeleton: () => null,
}))

mock.module("@/components/atoms", () => ({
  Breadcrumbs: () => null,
}))

mock.module("@/components/sections", () => ({
  WelcomeHero: () => null,
  TargetAudienceSection: () => null,
  IntegratedSolutionsSection: () => null,
  HowItWorksSection: () => null,
  TrustAndFaqSection: () => null,
  SearchProductsListing: () => null,
  ProductListing: () => null,
  SellerPageHeader: () => null,
}))

mock.module("@/components/organisms", () => ({
  SellerTabs: () => null,
}))

mock.module("@/app/not-found", () => ({
  default: () => null,
}))

mock.module("@/lib/helpers/isBot", () => ({
  default: () => false,
}))

mock.module("@/lib/data/cart", () => ({
  retrieveCart: async () => null,
  // Other application modules import this server action from the same
  // module even though the layout metadata test never invokes it.
  addToCart: async () => undefined,
}))

// The layout metadata test does not exercise cart interactions. Keep the
// client provider boundary inert so importing layout metadata does not load
// the unrelated cart mutation tree.
mock.module("@/components/providers", () => ({
  CartProvider: ({ children }: React.PropsWithChildren) => children,
}))

mock.module("next/link", () => ({
  default: ({ href, children, ...props }: Record<string, unknown>) =>
    React.createElement("a", { href: String(href), ...props }, children as React.ReactNode),
}))

mock.module("next/navigation", () => ({
  useRouter: () => ({ push: () => {}, replace: () => {} }),
  usePathname: () => `/${activeLocale}`,
  useParams: () => ({ locale: activeLocale }),
  useSearchParams: () => ({ get: () => "synthetic-verification-token" }),
  redirect: () => {},
  notFound: () => {
    throw new Error("NEXT_NOT_FOUND")
  },
}))

import { renderToString } from "react-dom/server"

describe("DoğruAdres Kurumsal Karşılama Sayfası (Issue #255)", () => {
  let CORPORATE_NAV_LINKS: ReadonlyArray<{ href: string; label: string; testId: string }>
  let WelcomeHero: React.ComponentType
  let TargetAudienceSection: React.ComponentType
  let IntegratedSolutionsSection: React.ComponentType
  let HowItWorksSection: React.ComponentType
  let TrustAndFaqSection: React.ComponentType
  let Footer: React.ComponentType
  let generateMetadata: typeof import("../../../../app/[locale]/(main)/page").generateMetadata
  let Home: (args: { params: Promise<{ locale: string }> }) => Promise<React.ReactElement>

  beforeAll(async () => {
    const mod = await import("../index")
    CORPORATE_NAV_LINKS = mod.CORPORATE_NAV_LINKS
    WelcomeHero = mod.WelcomeHero
    TargetAudienceSection = mod.TargetAudienceSection
    IntegratedSolutionsSection = mod.IntegratedSolutionsSection
    HowItWorksSection = mod.HowItWorksSection
    TrustAndFaqSection = mod.TrustAndFaqSection
    const footerMod = await import("../../../organisms/Footer/Footer")
    Footer = footerMod.Footer
    const pageMod = await import("../../../../app/[locale]/(main)/page")
    generateMetadata = pageMod.generateMetadata
    Home = pageMod.default
  })

  describe("Bölüm 1: Kurumsal Gezinme Bağlantıları (CORPORATE_NAV_LINKS)", () => {
    it("exposes all four corporate section anchors", () => {
      expect(CORPORATE_NAV_LINKS.map((l) => l.href)).toEqual([
        "/#kimler-icin",
        "/#cozumler",
        "/#nasil-calisir",
        "/#guven-ve-sss",
      ])
    })
  })

  describe("Bölüm 2: Ana Tanıtım (WelcomeHero)", () => {
    it("renders the approved slogan verbatim and positioning text", () => {
      const html = renderToString(<WelcomeHero />)
      expect(html).toContain('data-testid="welcome-hero"')
      expect(html).toContain("Doğru müşteriye, doğru tedarikçiye, doğru fiyatla")
      expect(html).toContain("DoğruAdres’te")
      expect(html).toContain("ulaşın.")

      expect(html).toContain(
        "DoğruAdres, otomotiv sektöründeki profesyonel işletmeler için yalnız bir pazaryeri değil"
      )
      expect(html).toContain("Servis/onarım, perakende yedek parça mağazası")
      expect(html).toContain("toptancı/distribütör, üretici, filo/kurumsal araç işletmecisi")
      expect(html).toContain("sigorta/hasar yönetimi")

      expect(html).toContain('data-testid="welcome-hero-login-cta"')
      expect(html).toContain('data-testid="welcome-hero-register-cta"')
      expect(html).toContain('href="/tr/login"')
      expect(html).toContain('href="/tr/register"')

      expect(html).toContain("Tamamen Kapalı AI4B")
      expect(html).toContain("Doğrulanmış İşletmeler")
      expect(html).toContain("Bütünleşik Süreçler")
    })
  })

  describe("Bölüm 3: DoğruAdres Kimler İçin? (TargetAudienceSection)", () => {
    it("renders all 6 approved activity groups with semantic IDs and descriptions", () => {
      const html = renderToString(<TargetAudienceSection />)
      expect(html).toContain('id="kimler-icin"')
      expect(html).toContain("DoğruAdres Kimler İçin?")

      const expectedAudiences = [
        "Servis ve Onarım İşletmeleri",
        "Perakende Yedek Parça Mağazaları",
        "Toptancı ve Distribütörler",
        "Üreticiler",
        "Filo ve Kurumsal Araç İşletmecileri",
        "Sigorta ve Hasar Yönetimi",
      ]

      for (const audience of expectedAudiences) {
        expect(html).toContain(audience)
      }

      expect(html).not.toContain("Snag your style")
      expect(html).not.toContain("trending listings")
    })
  })

  describe("Bölüm 4: Tek Platform, Bütünleşik Çözümler (IntegratedSolutionsSection)", () => {
    it("renders all 6 integrated modules without in-development badges", () => {
      const html = renderToString(<IntegratedSolutionsSection />)
      expect(html).toContain('id="cozumler"')
      expect(html).toContain("Tek Platform, Bütünleşik Çözümler")

      const expectedSolutions = [
        "AI4B Ticaret ve Tedarik",
        "İş İlanları Panosu",
        "Muhasebe ve Finans",
        "Filo Yönetimi",
        "Müşteri Segmentasyonu",
        "İşletme Uygulamaları",
      ]

      for (const solution of expectedSolutions) {
        expect(html).toContain(solution)
      }

      expect(html).not.toContain("yakında")
      expect(html).not.toContain("Geliştirme Aşamasında")
      expect(html).not.toContain("Coming Soon")
    })
  })

  describe("Bölüm 5: DoğruAdres Nasıl Çalışır? (HowItWorksSection)", () => {
    it("renders the 4-step workflow from personal account to integrated modules", () => {
      const html = renderToString(<HowItWorksSection />)
      expect(html).toContain('id="nasil-calisir"')
      expect(html).toContain("DoğruAdres Nasıl Çalışır?")

      expect(html).toContain("01")
      expect(html).toContain("Kişisel Hesap Oluşturma")
      expect(html).toContain("02")
      expect(html).toContain("İşletme Başvurusu ve Doğrulama")
      expect(html).toContain("03")
      expect(html).toContain("Yetkili Şirket Çalışma Alanı")
      expect(html).toContain("04")
      expect(html).toContain("Mağaza, Tedarik ve Modüller")

      expect(html).toContain("otomatik onay, koşulsuz mağaza açma veya garantili indirim vaat edilmez")
    })
  })

  describe("Bölüm 6: Kurumsal Güven Yaklaşımı ve SSS (TrustAndFaqSection)", () => {
    it("renders closed AI4B privacy, pricing, and verification FAQs", () => {
      const html = renderToString(<TrustAndFaqSection />)
      expect(html).toContain('id="guven-ve-sss"')
      expect(html).toContain("Kurumsal Güven Yaklaşımı ve SSS")

      expect(html).toContain("DoğruAdres neden bütünüyle kapalı bir AI4B platformudur?")
      expect(html).toContain("Kişisel hesap ile şirket çalışma alanı arasındaki fark nedir?")
      expect(html).toContain("İşletme başvurusu nasıl incelenir ve onaylanır?")
      expect(html).toContain("Fiyatlandırma nasıl belirlenir ve çalışır?")
      expect(html).toContain("Kişisel ve kurumsal veriler nasıl korunur?")
      expect(html).toContain("Hangi otomotiv işletmeleri platforma katılabilir?")

      expect(html).toContain("geçerli en uygun fiyatı görür")
      expect(html).toContain("yalnızca ilgili şirketin yetkili kullanıcıları erişebilir")
      expect(html).not.toContain("fail-closed")
      expect(html).not.toContain("KVKK mevzuatına ve yetkilendirme ilkelerine tam uyumludur")
      expect(html).not.toContain("%100 güvenli")
      expect(html).not.toContain("garantili en ucuz")
    })
  })

  describe("Bölüm 7: Altbilgi (Footer)", () => {
    it("renders corporate identity, policy links, and copyright", () => {
      const html = renderToString(<Footer />)
      expect(html).toContain('data-testid="footer"')
      expect(html).toContain("DoğruAdres")
      expect(html).toContain("Kullanım Koşulları")
      expect(html).toContain("Gizlilik ve KVKK Politikası")
      expect(html).toContain("Çerez Politikası")
      expect(html).toContain("© 2026 DoğruAdres. Tüm hakları saklıdır.")
      expect(html).toContain('href="/tr/login"')
      expect(html).toContain('href="/tr/register"')
      expect(html).toContain('href="/tr/forgot-password"')
      expect(html).not.toContain('reset-password')
      expect(html).not.toContain("Fleek")
    })
  })

  describe("Bölüm 8: Ayrı /login ve /register Sayfaları (Stitch Split-Screen)", () => {
    it("paints no credential form before the server session check settles", async () => {
      const { LoginClient } = await import(
        "../../../../app/[locale]/(auth)/login/LoginClient"
      )
      // SSR/initial paint is the checking state only: an authenticated or
      // locked visitor must never see the credential form, even briefly.
      // The effect then routes authenticated -> /personal, locked ->
      // lock screen, anonymous -> the form.
      const html = renderToString(<LoginClient />)
      expect(html).toContain("Oturum durumu kontrol ediliyor")
      expect(html).not.toContain('data-testid="login-form"')
      expect(html).not.toContain('data-testid="register-form"')
    })

    it("renders RegisterClient with canonical Person fields and link to /login", async () => {
      const { RegisterClient } = await import(
        "../../../../app/[locale]/(auth)/register/RegisterClient"
      )
      const html = renderToString(<RegisterClient />)
      expect(html).toContain('data-testid="register-form"')
      expect(html).toContain('name="first_name"')
      expect(html).toContain('name="last_name"')
      expect(html).toContain('name="email"')
      expect(html).toContain('name="mobile_phone"')
      expect(html).toContain('name="password"')
      expect(html).toContain('name="confirm_password"')
      expect(html).toContain('minLength="8"')
      expect(html).toContain('data-testid="password-strength-label"')
      expect(html).toContain('data-testid="register-to-login-link"')
      expect(html).toContain('href="/tr/login"')
      expect(html).not.toContain('data-testid="login-form"')
    })
  })

  describe("SEO metadata and JSON-LD brand contract (#638)", () => {
    it("normalizes repeated trailing slashes when building the approved logo URL", async () => {
      const { getApprovedSiteLogoUrl } = await import(
        "@/lib/helpers/brand-metadata"
      )
      expect(
        getApprovedSiteLogoUrl("https://store.example.invalid///"),
      ).toBe("https://store.example.invalid/Logo.svg")
    })

    it("uses the approved DoğruAdres brand and real 188x40 SVG dimensions", async () => {
      const originalBase = process.env.NEXT_PUBLIC_BASE_URL
      const originalName = process.env.NEXT_PUBLIC_SITE_NAME
      const originalDescription = process.env.NEXT_PUBLIC_SITE_DESCRIPTION
      try {
        process.env.NEXT_PUBLIC_BASE_URL = "https://store.example.invalid/"
        process.env.NEXT_PUBLIC_SITE_NAME = "LegacyBrand"
        process.env.NEXT_PUBLIC_SITE_DESCRIPTION = "Unapproved environment description"

        const overridden = await generateMetadata({
          params: Promise.resolve({ locale: "tr" }),
        })
        expect(overridden.title).toEqual({
          absolute: "DoğruAdres | Kurumsal Otomotiv AI4B Platformu",
        })
        expect(overridden.description).toContain("Doğru müşteriye")
        expect(overridden.openGraph?.siteName).toBe("DoğruAdres")
        expect(overridden.openGraph?.title).toBe(
          "DoğruAdres | Kurumsal Otomotiv AI4B Platformu",
        )
        const overriddenImages = overridden.openGraph?.images
        const overriddenPrimaryImage = Array.isArray(overriddenImages)
          ? overriddenImages[0]
          : overriddenImages
        expect(overriddenPrimaryImage).toEqual(
          expect.objectContaining({
            url: "https://store.example.invalid/Logo.svg",
            width: 188,
            height: 40,
            alt: "DoğruAdres Kurumsal Logo",
          }),
        )
        const twitterMetadata = overridden.twitter as unknown as
          | { card?: string; images?: string[] }
          | null
          | undefined
        expect(twitterMetadata?.card).toBe("summary")
        expect(twitterMetadata?.images).toEqual([
          "https://store.example.invalid/Logo.svg",
        ])

        delete process.env.NEXT_PUBLIC_SITE_NAME
        delete process.env.NEXT_PUBLIC_SITE_DESCRIPTION
        const withoutOverrides = await generateMetadata({
          params: Promise.resolve({ locale: "ar" }),
        })
        expect(withoutOverrides.openGraph?.siteName).toBe("DoğruAdres")
        const withoutOverridesImages = withoutOverrides.openGraph?.images
        const withoutOverridesPrimaryImage = Array.isArray(withoutOverridesImages)
          ? withoutOverridesImages[0]
          : withoutOverridesImages
        expect(withoutOverridesPrimaryImage).toEqual(
          expect.objectContaining({ width: 188, height: 40 }),
        )
      } finally {
        if (originalBase === undefined) delete process.env.NEXT_PUBLIC_BASE_URL
        else process.env.NEXT_PUBLIC_BASE_URL = originalBase
        if (originalName === undefined) delete process.env.NEXT_PUBLIC_SITE_NAME
        else process.env.NEXT_PUBLIC_SITE_NAME = originalName
        if (originalDescription === undefined) delete process.env.NEXT_PUBLIC_SITE_DESCRIPTION
        else process.env.NEXT_PUBLIC_SITE_DESCRIPTION = originalDescription
      }
    })

    it("emits the approved brand, URL, logo, and description in the rendered JSON-LD", async () => {
      const originalBase = process.env.NEXT_PUBLIC_BASE_URL
      const originalName = process.env.NEXT_PUBLIC_SITE_NAME
      try {
        process.env.NEXT_PUBLIC_BASE_URL = "https://store.example.invalid"
        process.env.NEXT_PUBLIC_SITE_NAME = "LegacyBrand"

        const element = await Home({
          params: Promise.resolve({ locale: "ar" }),
        })
        const html = renderToString(element)
        const scriptJson = (id: string) => {
          const start = html.indexOf(`<script id="${id}"`)
          const contentStart = html.indexOf(">", start) + 1
          const contentEnd = html.indexOf("</script>", contentStart)
          if (start < 0 || contentStart <= 0 || contentEnd < 0) return null
          return JSON.parse(html.slice(contentStart, contentEnd))
        }
        const organization = scriptJson("ld-org")
        const website = scriptJson("ld-website")
        expect(organization).not.toBeNull()
        expect(website).not.toBeNull()
        expect(organization.name).toBe("DoğruAdres")
        expect(organization.url).toBe("https://store.example.invalid/ar")
        expect(organization.logo).toBe("https://store.example.invalid/Logo.svg")
        expect(organization.description).toContain("Doğru müşteriye")
        expect(website.name).toBe("DoğruAdres")
        expect(website.url).toBe("https://store.example.invalid/ar")
        expect(html).not.toContain("LegacyBrand")
      } finally {
        if (originalBase === undefined) delete process.env.NEXT_PUBLIC_BASE_URL
        else process.env.NEXT_PUBLIC_BASE_URL = originalBase
        if (originalName === undefined) delete process.env.NEXT_PUBLIC_SITE_NAME
        else process.env.NEXT_PUBLIC_SITE_NAME = originalName
      }
    })
  })

  describe("WCAG 2.2 AA & RTL (#242 / #131)", () => {
    it("sets rtl direction for Arabic locale and ltr for Turkish/English", async () => {
      const { getDocumentDirection } = await import(
        "../../../atoms/HtmlLangSetter/HtmlLangSetter"
      )
      expect(getDocumentDirection("tr")).toBe("ltr")
      expect(getDocumentDirection("en")).toBe("ltr")
      expect(getDocumentDirection("ar")).toBe("rtl")
      expect(getDocumentDirection("AR")).toBe("rtl")
    })
  })

  describe("Approved brand metadata across Storefront route families (#638)", () => {
    it("keeps category listing and category detail metadata on the approved brand", async () => {
      const originalBase = process.env.NEXT_PUBLIC_BASE_URL
      process.env.NEXT_PUBLIC_BASE_URL = "https://store.example.invalid/"
      try {
        const [listing, detail] = await Promise.all([
          import("../../../../app/[locale]/(main)/categories/page"),
          import("../../../../app/[locale]/(main)/categories/[category]/page"),
        ])
        const listingMetadata = await listing.generateMetadata({
          params: Promise.resolve({ locale: "tr" }),
        })
        const detailMetadata = await detail.generateMetadata({
          params: Promise.resolve({ locale: "ar", category: "approved-parts" }),
        })

        expect(listingMetadata.description).toBe("Browse all products on DoğruAdres")
        expect(listingMetadata.openGraph?.siteName).toBe("DoğruAdres")
        expect(listingMetadata.alternates?.canonical).toBe(
          "https://store.example.invalid/tr/categories",
        )
        expect(detailMetadata.description).toBe("Approved Parts Category - DoğruAdres")
        expect(detailMetadata.openGraph?.siteName).toBe("DoğruAdres")
        expect(detailMetadata.alternates?.canonical).toBe(
          "https://store.example.invalid/ar/categories/approved-parts",
        )
      } finally {
        if (originalBase === undefined) delete process.env.NEXT_PUBLIC_BASE_URL
        else process.env.NEXT_PUBLIC_BASE_URL = originalBase
      }
    })

    it("keeps collection and seller metadata on the approved brand", async () => {
      const originalBase = process.env.NEXT_PUBLIC_BASE_URL
      process.env.NEXT_PUBLIC_BASE_URL = "https://store.example.invalid/"
      try {
        const [collections, sellers] = await Promise.all([
          import("../../../../app/[locale]/(main)/collections/[handle]/page"),
          import("../../../../app/[locale]/(main)/sellers/[handle]/page"),
        ])
        const collectionMetadata = await collections.generateMetadata({
          params: Promise.resolve({ locale: "en", handle: "approved-collection" }),
        })
        const sellerMetadata = await sellers.generateMetadata({
          params: Promise.resolve({ locale: "tr", handle: "approved-seller" }),
        })

        expect(collectionMetadata.description).toBe("Approved Collection - DoğruAdres")
        expect(collectionMetadata.openGraph?.siteName).toBe("DoğruAdres")
        expect(collectionMetadata.alternates?.canonical).toBe(
          "https://store.example.invalid/en/collections/approved-collection",
        )
        expect(sellerMetadata.description).toBe("Approved Seller - DoğruAdres")
        expect(sellerMetadata.openGraph?.siteName).toBe("DoğruAdres")
        expect(sellerMetadata.alternates?.canonical).toBe(
          "https://store.example.invalid/tr/sellers/approved-seller",
        )
      } finally {
        if (originalBase === undefined) delete process.env.NEXT_PUBLIC_BASE_URL
        else process.env.NEXT_PUBLIC_BASE_URL = originalBase
      }
    })

    it("uses the approved brand in shared layout and product/category SEO helpers", async () => {
      const originalBase = process.env.NEXT_PUBLIC_BASE_URL
      process.env.NEXT_PUBLIC_BASE_URL = "https://store.example.invalid/"
      try {
        const [layout, seo] = await Promise.all([
          import("../../../../app/layout"),
          import("@/lib/helpers/seo"),
        ])
        expect(layout.metadata.title).toEqual({
          template: "%s | DoğruAdres",
          default: "DoğruAdres",
        })
        expect(layout.metadata.description).toContain("Doğru müşteriye")

        const product = {
          id: "product-id",
          title: "Approved Product",
          handle: "approved-product",
          thumbnail: null,
        } as Parameters<typeof seo.generateProductMetadata>[0]
        const category = {
          id: "category-id",
          name: "Approved Parts",
          handle: "approved-parts",
        } as Parameters<typeof seo.generateCategoryMetadata>[0]

        const productMetadata = await seo.generateProductMetadata(product, "tr")
        const categoryMetadata = await seo.generateCategoryMetadata(category)

        expect(productMetadata.description).toBe("Approved Product - DoğruAdres")
        expect(productMetadata.openGraph?.siteName).toBe("DoğruAdres")
        expect(productMetadata.alternates?.canonical).toBe(
          "https://store.example.invalid/tr/products/approved-product",
        )
        expect(categoryMetadata.description).toBe("Approved Parts Category - DoğruAdres")
        expect(categoryMetadata.openGraph?.siteName).toBe("DoğruAdres")
      } finally {
        if (originalBase === undefined) delete process.env.NEXT_PUBLIC_BASE_URL
        else process.env.NEXT_PUBLIC_BASE_URL = originalBase
      }
    })
  })

})
