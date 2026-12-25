import type { MetadataRoute } from "next"
import { getPublicSiteOrigin } from "../lib/helpers/hreflang"

// These routes are intentionally excluded from crawler discovery. They include
// the canonical B2B workspace and the legacy B2C commerce paths closed by #243.
const PRIVATE_OR_CLOSED_ROUTES = [
  "/api/",
  "/personal",
  "/organization",
  "/platform",
  "/products",
  "/categories",
  "/collections",
  "/cart",
  "/checkout",
  "/order",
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
