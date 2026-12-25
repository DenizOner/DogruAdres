/**
 * Türkiye business-day calendar. Weekends are skipped and official
 * holidays (fixed dates + religious holidays are supplied by the caller
 * as ISO date strings for the relevant year) are skipped. All day math
 * is done in Europe/Istanbul wall time so "today" follows local users.
 * The holiday supply is an explicit input: unknown years fall back to
 * weekends-only instead of guessing religious dates.
 */

const ISTANBUL_TZ = "Europe/Istanbul"

function istanbulNowParts(at: Date): { year: number; month: number; day: number } {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: ISTANBUL_TZ,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(at)
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value ?? "0")
  return { year: get("year"), month: get("month"), day: get("day") }
}

/** Calendar year as observed in Istanbul, not the server/UTC year. */
export function istanbulCalendarYear(at: Date = new Date()): number {
  return istanbulNowParts(at).year
}

function isoDateUTC(year: number, month: number, day: number): string {
  const mm = String(month).padStart(2, "0")
  const dd = String(day).padStart(2, "0")
  return `${year}-${mm}-${dd}`
}

function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate()
}

function nextIstanbulDay(y: number, m: number, d: number): { year: number; month: number; day: number } {
  let day = d + 1
  let month = m
  let year = y
  if (day > daysInMonth(year, month)) {
    day = 1
    month += 1
    if (month > 12) {
      month = 1
      year += 1
    }
  }
  return { year, month, day }
}

function istanbulWeekday(year: number, month: number, day: number): number {
  // UTC noon of that calendar date has the same weekday as the Istanbul date.
  return new Date(Date.UTC(year, month - 1, day, 12)).getUTCDay()
}

/** Fixed-date Turkish official holidays (month-day). Religious holidays
 * vary by year and must be supplied by the caller for exactness; the
 * fixed set below is always applied. */
export const TR_FIXED_HOLIDAYS: readonly string[] = Object.freeze([
  "01-01", // New Year
  "04-23", // National Sovereignty and Children’s Day
  "05-01", // Labour and Solidarity Day
  "05-19", // Commemoration of Atatürk, Youth and Sports Day
  "07-15", // Democracy and National Unity Day
  "08-30", // Victory Day
  "10-29", // Republic Day
])

/** Religious official holidays (Diyanet calendar), full leave days only
 * (arafe half-days excluded — they remain business days). Beyond the
 * covered years the calendar falls back to caller-supplied dates. */
export const TR_RELIGIOUS_HOLIDAYS: Readonly<Record<number, readonly string[]>> = Object.freeze({
  2026: Object.freeze([
    "2026-03-20", "2026-03-21", "2026-03-22", // Ramazan Bayramı
    "2026-05-27", "2026-05-28", "2026-05-29", "2026-05-30", // Kurban Bayramı
  ]),
  2027: Object.freeze([
    "2027-03-09", "2027-03-10", "2027-03-11",
    "2027-05-16", "2027-05-17", "2027-05-18", "2027-05-19",
  ]),
  2028: Object.freeze([
    "2028-02-26", "2028-02-27", "2028-02-28",
    "2028-05-05", "2028-05-06", "2028-05-07", "2028-05-08",
  ]),
})

export function turkishHolidaySetForYears(years: Iterable<number>, extra?: Iterable<string>): Set<string> {
  const out = new Set<string>()
  for (const y of years) {
    const rel = TR_RELIGIOUS_HOLIDAYS[y]
    if (rel) for (const d of rel) out.add(d)
  }
  if (extra) for (const d of extra) if (/^\d{4}-\d{2}-\d{2}$/.test(d)) out.add(d)
  return out
}

export interface BusinessDayOptions {
  /** Extra ISO dates (YYYY-MM-DD) to skip, e.g. religious holidays for
   * the spanned years. Empty means weekends + fixed holidays only. */
  extraHolidayDates?: readonly string[]
  /** Injectable "now" for tests. */
  at?: Date
}

export function isBusinessDay(
  year: number,
  month: number,
  day: number,
  extraHolidayDates: ReadonlySet<string>
): boolean {
  const dow = istanbulWeekday(year, month, day)
  if (dow === 0 || dow === 6) return false
  const iso = isoDateUTC(year, month, day)
  if (extraHolidayDates.has(iso)) return false
  const md = `${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`
  if (TR_FIXED_HOLIDAYS.includes(md)) return false
  return true
}

/**
 * Add `businessDays` Istanbul business days to `start`, skipping
 * weekends and Turkish official holidays. The result is end-of-day in
 * Istanbul on the target business day (23:59:59.999 local), expressed
 * as a UTC instant.
 */
export function addBusinessDaysIstanbul(start: Date, businessDays: number, options?: BusinessDayOptions): Date {
  const days = Math.max(1, Math.min(365, Math.trunc(businessDays)))
  const startParts = istanbulNowParts(options?.at ?? start)
  // Default: built-in religious calendar for spanned years + fixed dates.
  // Years outside the built-in map rely on caller-supplied extras.
  const years = new Set<number>()
  for (let y = startParts.year; y <= startParts.year + 2; y++) years.add(y)
  const extra = turkishHolidaySetForYears(years, options?.extraHolidayDates)
  let cur = startParts
  let added = 0
  // Guard against pathological loops.
  let guard = 0
  while (added < days && guard < days * 4 + 40) {
    cur = nextIstanbulDay(cur.year, cur.month, cur.day)
    guard += 1
    if (isBusinessDay(cur.year, cur.month, cur.day, extra)) added += 1
  }
  // End of Istanbul day cur -> UTC instant. Istanbul is UTC+3 year-round.
  return new Date(Date.UTC(cur.year, cur.month - 1, cur.day, 20, 59, 59, 999))
}

export function isQuoteExpired(validUntil: Date | string | null | undefined, at?: Date): boolean {
  if (!validUntil) return false
  const t = validUntil instanceof Date ? validUntil.getTime() : new Date(validUntil).getTime()
  if (!Number.isFinite(t)) return false
  return t < (at ?? new Date()).getTime()
}
