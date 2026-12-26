import {
  APPROVED_SITE_DESCRIPTION,
  APPROVED_SITE_NAME,
  getApprovedSiteLogoUrl,
} from "./brand-metadata"

export function buildOrganizationStructuredData({
  baseUrl,
  locale,
}: {
  baseUrl: string
  locale: string
}) {
  return {
    "@context": "https://schema.org",
    "@type": "Organization",
    name: APPROVED_SITE_NAME,
    url: `${baseUrl.replace(/\/+$/, "")}/${locale}`,
    logo: getApprovedSiteLogoUrl(baseUrl),
    description: APPROVED_SITE_DESCRIPTION,
  }
}

export function buildWebsiteStructuredData({
  baseUrl,
  locale,
  inLanguage,
}: {
  baseUrl: string
  locale: string
  inLanguage: string
}) {
  return {
    "@context": "https://schema.org",
    "@type": "WebSite",
    name: APPROVED_SITE_NAME,
    url: `${baseUrl.replace(/\/+$/, "")}/${locale}`,
    inLanguage,
  }
}
