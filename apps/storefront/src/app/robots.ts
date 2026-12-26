import type { MetadataRoute } from "next"
import {
  getPublicSiteOrigin,
  SUPPORTED_STOREFRONT_LOCALES,
} from "../lib/helpers/hreflang"

// These routes are intentionally excluded from crawler discovery. They include
// the canonical B2B workspace and the legacy B2C commerce paths closed by #243.
const CLOSED_COMMERCE_ROUTES = [
  "/products",
  "/categories",
  "/collections",
  "/cart",
  "/checkout",
  "/order",
  "/sellers",
  "/user",
] as const

const PRIVATE_OR_CLOSED_ROUTES = [
  "/api/",
  "/personal",
  "/organization",
  "/platform",
  // Keep the legacy unprefixed paths closed as well.
  ...CLOSED_COMMERCE_ROUTES,
  // Next.js route groups are not URL segments: these pages are actually
  // exposed beneath /tr, /en, and /ar. Disallow their real public paths too.
  ...SUPPORTED_STOREFRONT_LOCALES.flatMap((locale) =>
    CLOSED_COMMERCE_ROUTES.map((route) => `/${locale}${route}`)
  ),
]

export default function robots(): MetadataRoute.Robots {
  const origin = getPublicSiteOrigin(process.env.NEXT_PUBLIC_BASE_URL)

  const result: MetadataRoute.Robots = {
    rules: [
      {
        userAgent: "*",
        allow: "/",
        disallow: PRIVATE_OR_CLOSED_ROUTES,
      },
    ],
  }

  // Advertise a sitemap only when the configured public origin is valid.
  if (origin) {
    result.sitemap = `${origin}/sitemap.xml`
  }

  return result
}
