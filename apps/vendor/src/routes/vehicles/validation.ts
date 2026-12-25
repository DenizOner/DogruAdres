export interface VehicleItem {
  id: string
  organization_id: string
  plate: string | null
  plate_key: string | null
  vin: string | null
  vin_key: string | null
  label: string | null
  make: string | null
  model: string | null
  model_year: number | null
  created_at: string
  updated_at: string
}

export interface OrgInfo {
  id: string
  name: string
  role: "owner" | "admin" | "member"
  status: string
}

export interface VehicleFormValues {
  plate: string
  vin: string
  label: string
  make: string
  model: string
  model_year: string
}

export const initialFormValues: VehicleFormValues = {
  plate: "",
  vin: "",
  label: "",
  make: "",
  model: "",
  model_year: "",
}

const PLATE_P1_REGEX = /^[A-Za-z0-9 \u00a0-]*$/
const VIN_C1_REGEX = /^[A-Za-z0-9./-]*$/
const AUX_FORBIDDEN_REGEX =
  /[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}\u034f\u115f\u1160\u17b4\u17b5\u3164\ufe00-\ufe0f\uffa0\u{e0100}-\u{e01ef}]/u

export function codePointLength(value: string): number {
  return [...value].length
}

/**
 * Computes canonical P1 plate_key if and only if the raw value satisfies P1 rules.
 * Returns null if invalid or empty/separator-only.
 */
export function computePlateKeyPreview(rawPlate: string): string | null {
  if (!rawPlate || codePointLength(rawPlate) > 64 || !PLATE_P1_REGEX.test(rawPlate)) {
    return null
  }
  const key = rawPlate.replace(/[ \u00a0-]/g, "").toUpperCase()
  return key.length > 0 ? key : null
}

/**
 * Computes canonical C1 vin_key if and only if the raw value satisfies C1 rules.
 * Trims ONLY outer ASCII spaces (U+0020). Returns null if invalid or empty.
 */
export function computeVinKeyPreview(rawVin: string): string | null {
  if (!rawVin || codePointLength(rawVin) > 128) {
    return null
  }
  const outerTrimmed = rawVin.replace(/^ +| +$/g, "")
  if (!outerTrimmed || !VIN_C1_REGEX.test(outerTrimmed)) {
    return null
  }
  return outerTrimmed.toUpperCase()
}

/**
 * Normalizes a plate search query using P1 rules (strips ASCII space, NBSP, hyphen; ASCII uppercase).
 * Returns empty string if query contains non-P1 characters or only separators.
 */
export function normalizePlateSearchQuery(query: string): string {
  if (!query || !PLATE_P1_REGEX.test(query)) {
    return ""
  }
  return query.replace(/[ \u00a0-]/g, "").toUpperCase()
}

export function filterVehicles(vehicles: VehicleItem[], searchQuery: string): VehicleItem[] {
  const q = searchQuery.trim().toLowerCase()
  const plateQuery = normalizePlateSearchQuery(searchQuery)
  if (!q && !plateQuery) return vehicles

  return vehicles.filter((v) => {
    const matchPlate =
      (plateQuery && q ? v.plate?.toLowerCase().includes(q) : false) ||
      (plateQuery ? v.plate_key?.includes(plateQuery) : false)
    const matchVin = q ? v.vin?.toLowerCase().includes(q) || v.vin_key?.toLowerCase().includes(q) : false
    const matchMake = q ? v.make?.toLowerCase().includes(q) : false
    const matchModel = q ? v.model?.toLowerCase().includes(q) : false
    const matchLabel = q ? v.label?.toLowerCase().includes(q) : false
    const matchYear = q && v.model_year ? String(v.model_year).includes(q) : false
    return Boolean(matchPlate || matchVin || matchMake || matchModel || matchLabel || matchYear)
  })
}

// Client-side validation helpers matching server P1/C1/V-01..V-06 rules exactly.
// Validates BEFORE normalization/trimming so invalid Unicode or control chars are never silently erased.
export function validateVehicleForm(
  values: VehicleFormValues,
  t?: (key: string) => string
): Record<string, string> {
  const errors: Record<string, string> = {}
  const tr = (key: string, fallback: string) => (t ? t(key) : fallback)

  const rawPlate = values.plate ?? ""
  const rawVin = values.vin ?? ""
  const outerTrimmedVin = rawVin.replace(/^ +| +$/g, "")

  let plateValid = true
  let plateKey = ""
  if (rawPlate !== "") {
    if (codePointLength(rawPlate) > 64) {
      errors.plate = tr("vehicles.validation.plateMaxLength", "Plaka en fazla 64 karakter olabilir.")
      plateValid = false
    } else if (!PLATE_P1_REGEX.test(rawPlate)) {
      errors.plate = tr(
        "vehicles.validation.plateInvalidChars",
        "Plaka yalnızca İngilizce harf (A-Z), rakam, boşluk ve tire içerebilir."
      )
      plateValid = false
    } else {
      plateKey = rawPlate.replace(/[ \u00a0-]/g, "").toUpperCase()
    }
  }

  let vinValid = true
  let vinKey = ""
  if (rawVin !== "") {
    if (codePointLength(rawVin) > 128) {
      errors.vin = tr("vehicles.validation.vinMaxLength", "Şasi numarası (VIN) en fazla 128 karakter olabilir.")
      vinValid = false
    } else if (outerTrimmedVin !== "" && !VIN_C1_REGEX.test(outerTrimmedVin)) {
      errors.vin = tr(
        "vehicles.validation.vinInvalidChars",
        "Şasi numarası yalnızca İngilizce harf (A-Z), rakam, nokta, eğik çizgi ve tire içerebilir."
      )
      vinValid = false
    } else {
      vinKey = outerTrimmedVin.toUpperCase()
    }
  }

  // V-01 & VEH-04: require at least one meaningful normalized identifier (not separator-only)
  if (plateValid && vinValid && !plateKey && !vinKey) {
    const msg = tr("vehicles.validation.plateOrVinRequired", "En az bir kimlikleyici (Plaka veya Şasi No) girilmelidir.")
    errors.plate = msg
    errors.vin = msg
  }

  if (values.make && (codePointLength(values.make) > 100 || AUX_FORBIDDEN_REGEX.test(values.make))) {
    errors.make = tr("vehicles.validation.makeMaxLength", "Marka en fazla 100 karakter olabilir.")
  }

  if (values.model && (codePointLength(values.model) > 100 || AUX_FORBIDDEN_REGEX.test(values.model))) {
    errors.model = tr("vehicles.validation.modelMaxLength", "Model en fazla 100 karakter olabilir.")
  }

  if (values.label && (codePointLength(values.label) > 100 || AUX_FORBIDDEN_REGEX.test(values.label))) {
    errors.label = tr("vehicles.validation.labelMaxLength", "Müşteri notu / etiketi en fazla 100 karakter olabilir.")
  }

  if (values.model_year && values.model_year.trim()) {
    const trimmedYear = values.model_year.trim()
    const yearNum = /^\d{4}$/.test(trimmedYear) ? Number(trimmedYear) : NaN
    if (!Number.isInteger(yearNum) || yearNum < 1886 || yearNum > 2100) {
      errors.model_year = tr(
        "vehicles.validation.modelYearInvalid",
        "Model yılı 1886 ile 2100 arasında geçerli bir tam sayı olmalıdır."
      )
    }
  }

  return errors
}

/** UI-only capability projection returned by GET /organization/vehicles.
 * The API re-evaluates the permission after the row lock on every mutation. */
export function canDeleteVehicle(permission: unknown): boolean {
  return permission === true
}
