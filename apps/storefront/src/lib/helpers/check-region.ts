import { listRegions } from "../data/regions"

const SUPPORTED_UI_LOCALES = new Set(["tr", "en", "ar"])

export const checkRegion = async (locale: string) => {
  if (SUPPORTED_UI_LOCALES.has(locale.toLowerCase())) {
    return true
  }
  const regions = await listRegions()
  const countries = regions
    ?.map((r) => {
      return r.countries?.map((c) => c.iso_2)
    })
    .flat()

  return countries.includes(locale) ? true : false
}
