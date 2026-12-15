/** HR input validation + pure domain helpers (unit-tested without a DB).
 * No statutory/accrual computation lives here: leave balances are explicit
 * ledger entries only (product-owner decision, 2026-12-13). */

export class HrInputError extends Error {
  readonly code: string
  constructor(code: string, message?: string) {
    super(message ?? code)
    this.code = code
  }
}

const invalid = (code: string): never => { throw new HrInputError(code) }

export const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v)

export function reqText(v: unknown, code: string, max = 255): string {
  if (typeof v !== "string" || v.trim().length === 0 || v.trim().length > max) invalid(code)
  return (v as string).trim()
}

export function optText(v: unknown, code: string, max = 500): string | null {
  if (v === undefined || v === null) return null
  if (typeof v !== "string" || v.trim().length > max) invalid(code)
  const t = (v as string).trim()
  return t.length === 0 ? null : t
}

/** Strict YYYY-MM-DD at UTC midnight; rejects rollovers like 2026-02-30. */
export function parseDateOnly(v: unknown, code = "HR_INVALID_DATE"): Date {
  if (typeof v !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(v)) invalid(code)
  const [y, m, d] = (v as string).split("-").map(Number)
  const dt = new Date(Date.UTC(y, m - 1, d))
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) invalid(code)
  return dt
}

export function parseDateTime(v: unknown, code = "HR_INVALID_DATETIME"): Date {
  if (typeof v !== "string" || v.trim().length === 0) invalid(code)
  const dt = new Date(v as string)
  if (!Number.isFinite(dt.getTime())) invalid(code)
  return dt
}

export const toDateValue = (d: Date): Date =>
  new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()))

/** Inclusive-exclusive-free date range overlap; null end means open-ended. */
export function rangesOverlap(
  aStart: Date, aEnd: Date | null,
  bStart: Date, bEnd: Date | null,
): boolean {
  const aE = aEnd ?? null
  const bE = bEnd ?? null
  if (aE !== null && aE < bStart) return false
  if (bE !== null && bE < aStart) return false
  return true
}

export function assertRange(start: Date, end: Date | null, code = "HR_INVALID_RANGE"): void {
  if (end !== null && end < start) invalid(code)
}

export function reqInt(v: unknown, code: string, opts: { min?: number; max?: number } = {}): number {
  if (typeof v !== "number" || !Number.isInteger(v)) invalid(code)
  const n = v as number
  if (opts.min !== undefined && n < opts.min) invalid(code)
  if (opts.max !== undefined && n > opts.max) invalid(code)
  return n
}

export function reqEnum<T extends string>(v: unknown, allowed: readonly T[], code: string): T {
  if (typeof v !== "string" || !(allowed as readonly string[]).includes(v)) invalid(code)
  return v as T
}

/** Signed leave-ledger balance in minutes. Pure sum; no accrual rules. */
export function computeLeaveBalanceMinutes(entries: readonly { amount_minutes: number }[]): number {
  return entries.reduce((sum, e) => sum + e.amount_minutes, 0)
}

export type LeaveQuantity = { unit: "day" | "hour"; minutes: number }

/** Normalises a leave span. Day spans count calendar days of the inclusive
 * range at the leave type's OWN configured minutes_per_day (an explicit
 * company setting — never a universal 480 assumption); half_day narrows a
 * single day to exactly half of that factor (even factors only). Hour
 * spans use explicit minutes. No calendar/weekend/holiday logic and no
 * entitlement accrual: this is duration arithmetic only. */
export function leaveQuantity(input: {
  startsAt: Date; endsAt: Date; unit: "day" | "hour"; halfDay?: "first" | "second" | null; minutes?: number; minutesPerDay?: number | null
}): LeaveQuantity {
  if (input.unit === "hour") {
    const minutes = input.minutes
    if (typeof minutes !== "number" || !Number.isInteger(minutes) || minutes <= 0 || minutes > 24 * 60) {
      invalid("HR_INVALID_LEAVE_MINUTES")
    }
    if (input.endsAt < input.startsAt) invalid("HR_INVALID_RANGE")
    return { unit: "hour", minutes: minutes as number }
  }
  const mpd = input.minutesPerDay
  if (typeof mpd !== "number" || !Number.isInteger(mpd) || mpd < 1 || mpd > 1440) {
    invalid("HR_INVALID_MINUTES_PER_DAY")
  }
  const startDay = toDateValue(input.startsAt)
  const endDay = toDateValue(input.endsAt)
  if (endDay < startDay) invalid("HR_INVALID_RANGE")
  const days = Math.round((endDay.getTime() - startDay.getTime()) / 86400000) + 1
  let minutes = days * (mpd as number)
  if (input.halfDay === "first" || input.halfDay === "second") {
    if (days !== 1 || (mpd as number) % 2 !== 0) invalid("HR_INVALID_HALF_DAY")
    minutes = (mpd as number) / 2
  }
  return { unit: "day", minutes }
}

export function validateCompensationInput(v: unknown) {
  if (!isRecord(v)) invalid("HR_INVALID_COMPENSATION")
  const rec = v as Record<string, unknown>
  const amount = reqInt(rec.amount_minor, "HR_INVALID_AMOUNT_MINOR", { min: 1, max: 2147483647 })
  const currency = reqText(rec.currency, "HR_INVALID_CURRENCY", 3).toUpperCase()
  if (!/^[A-Z]{3}$/.test(currency)) invalid("HR_INVALID_CURRENCY")
  const kind = reqEnum(rec.kind, ["gross", "net"] as const, "HR_INVALID_COMPENSATION_KIND")
  const basis = reqEnum(rec.basis, ["hourly", "daily", "weekly", "monthly"] as const, "HR_INVALID_COMPENSATION_BASIS")
  const fromRaw = rec.effective_from ?? rec.effectiveFrom
  const toRaw = rec.effective_to ?? rec.effectiveTo ?? null
  const effectiveFrom = parseDateOnly(fromRaw, "HR_INVALID_EFFECTIVE_FROM")
  const effectiveTo = toRaw === null ? null : parseDateOnly(toRaw, "HR_INVALID_EFFECTIVE_TO")
  assertRange(effectiveFrom, effectiveTo, "HR_INVALID_EFFECTIVE_RANGE")
  return { amount_minor: amount, currency, kind, basis, effective_from: effectiveFrom, effective_to: effectiveTo }
}

export function validateSha256(v: unknown): string | null {
  if (v === undefined || v === null) return null
  if (typeof v !== "string" || !/^[a-f0-9]{64}$/.test(v)) invalid("HR_INVALID_SHA256")
  return v as string
}

export function validateSizeBytes(v: unknown): number | null {
  if (v === undefined || v === null) return null
  return reqInt(v, "HR_INVALID_SIZE_BYTES", { min: 0, max: 1073741824 })
}
