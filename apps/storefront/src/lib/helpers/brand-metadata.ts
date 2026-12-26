// Canonical public identity approved for the DoğruAdres welcome page (#255).
// Runtime host configuration may vary by deployment; brand identity may not.
export const APPROVED_SITE_NAME = "DoğruAdres"

export const APPROVED_SITE_DESCRIPTION =
  "Doğru müşteriye, doğru tedarikçiye, doğru fiyatla DoğruAdres’te ulaşın. Otomotiv sektöründeki profesyonel işletmeler için kapalı AI4B ticaret, tedarik ve entegre çözüm platformu."

export const APPROVED_SITE_LOGO_PATH = "/Logo.svg"

// These dimensions are read from the real apps/storefront/public/Logo.svg asset.
export const APPROVED_SITE_LOGO_DIMENSIONS = Object.freeze({
  width: 188,
  height: 40,
})

export function getApprovedSiteLogoUrl(baseUrl: string): string {
  return `${baseUrl.replace(/\/+$/, "")}${APPROVED_SITE_LOGO_PATH}`
}
