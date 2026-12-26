import type { Metadata } from "next"
import { headers } from "next/headers"
import Script from "next/script"

import {
  WelcomeHero,
  TargetAudienceSection,
  IntegratedSolutionsSection,
  HowItWorksSection,
  TrustAndFaqSection,
} from "@/components/sections/WelcomePage"
import { serializeJsonLd } from "@/lib/helpers/serialize-json-ld"
import { listRegions } from "@/lib/data/regions"
import {
  buildHreflangAlternates,
  getStorefrontLocales,
  toHreflang,
} from "@/lib/helpers/hreflang"
import {
  APPROVED_SITE_DESCRIPTION,
  APPROVED_SITE_LOGO_DIMENSIONS,
  APPROVED_SITE_NAME,
  getApprovedSiteLogoUrl,
} from "@/lib/helpers/brand-metadata"
import {
  buildOrganizationStructuredData,
  buildWebsiteStructuredData,
} from "@/lib/helpers/brand-structured-data"

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>
}): Promise<Metadata> {
  const { locale } = await params

  const headersList = await headers()
  const host = headersList.get("host")
  const protocol = headersList.get("x-forwarded-proto") || "https"
  const baseUrl = (process.env.NEXT_PUBLIC_BASE_URL || `${protocol}://${host}`).replace(/\/+$/, "")

  let locales: string[] = []
  try {
    locales = getStorefrontLocales(await listRegions())
  } catch {
    locales = [locale]
  }

  const { canonical, languages } = buildHreflangAlternates({
    baseUrl,
    path: "",
    locale,
    locales,
  })

  // Public identity is fixed by the approved #255 brand decision. Deployment
  // environment variables may change the host, but not the public brand.
  const title = `${APPROVED_SITE_NAME} | Kurumsal Otomotiv AI4B Platformu`
  const description = APPROVED_SITE_DESCRIPTION
  const ogImage = getApprovedSiteLogoUrl(baseUrl)
  const siteName = APPROVED_SITE_NAME

  return {
    title: { absolute: title },
    description,
    robots: {
      index: true,
      follow: true,
      googleBot: {
        index: true,
        follow: true,
        "max-image-preview": "large",
        "max-video-preview": -1,
        "max-snippet": -1,
      },
    },
    alternates: {
      canonical,
      languages,
    },
    openGraph: {
      // The selected asset is the real 188x40 logo, not a 1200x630 banner.
      title,
      description,
      url: canonical,
      siteName,
      type: "website",
      images: [
        {
          url: ogImage,
          width: APPROVED_SITE_LOGO_DIMENSIONS.width,
          height: APPROVED_SITE_LOGO_DIMENSIONS.height,
          alt: `${siteName} Kurumsal Logo`,
        },
      ],
    },
    twitter: {
      // A compact summary card matches the actual logo's wide 188x40 ratio.
      card: "summary",
      title,
      description,
      images: [ogImage],
    },
  }
}

export default async function Home({
  params,
}: {
  params: Promise<{ locale: string }>
}) {
  const { locale } = await params

  const headersList = await headers()
  const host = headersList.get("host")
  const protocol = headersList.get("x-forwarded-proto") || "https"
  const baseUrl = (process.env.NEXT_PUBLIC_BASE_URL || `${protocol}://${host}`).replace(/\/+$/, "")

  return (
    <main
      className="flex flex-col w-full text-primary"
      data-testid="welcome-page-main"
    >
      <Script
        id="ld-org"
        type="application/ld+json"
        dangerouslySetInnerHTML={{
          __html: serializeJsonLd(
            buildOrganizationStructuredData({ baseUrl, locale })
          ),
        }}
      />
      <Script
        id="ld-website"
        type="application/ld+json"
        dangerouslySetInnerHTML={{
          __html: serializeJsonLd(
            buildWebsiteStructuredData({
              baseUrl,
              locale,
              inLanguage: toHreflang(locale),
            })
          ),
        }}
      />

      {/* Bölüm 2: Ana Tanıtım (Hero) */}
      <WelcomeHero />

      {/* Bölüm 3: DoğruAdres Kimler İçin? (6 Onaylı Faaliyet Grubu) */}
      <TargetAudienceSection />

      {/* Bölüm 4: Tek Platform, Bütünleşik Çözümler (6 Modül) */}
      <IntegratedSolutionsSection />

      {/* Bölüm 5: DoğruAdres Nasıl Çalışır? (4 Adımlı Süreç) */}
      <HowItWorksSection />

      {/* Bölüm 6: Kurumsal Güven Yaklaşımı ve SSS (6 Soru-Cevap) */}
      <TrustAndFaqSection />
    </main>
  )
}
