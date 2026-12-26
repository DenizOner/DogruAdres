import type { MetadataRoute } from "next"

import {
  getPublicSiteOrigin,
  SUPPORTED_STOREFRONT_LOCALES,
} from "../lib/helpers/hreflang"

// Only the approved public localized welcome pages are indexable.
// No B2B workspace, account, or closed B2C commerce URL is discoverable here.
export default function sitemap(): MetadataRoute.Sitemap {
  const origin = getPublicSiteOrigin(process.env.NEXT_PUBLIC_BASE_URL)

  if (!origin) {
    return []
  }

  return SUPPORTED_STOREFRONT_LOCALES.map((locale) => ({
    url: `${origin}/${locale}`,
  }))
}
