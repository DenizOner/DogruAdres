"use client"

import { useParams, usePathname, useRouter } from "next/navigation"

const LOCALE_OPTIONS = [
  { code: "tr", label: "TR", name: "Türkçe" },
  { code: "en", label: "EN", name: "English" },
  { code: "ar", label: "AR", name: "العربية" },
] as const

export function LocaleSelector() {
  const params = useParams<{ locale?: string }>()
  const pathname = usePathname()
  const router = useRouter()
  const currentLocale = (params?.locale || "tr").toLowerCase()

  const handleChange = (nextLocale: string) => {
    if (nextLocale === currentLocale) return
    const stripped = pathname.replace(/^\/[a-z]{2}(?=\/|$)/i, "")
    const search = typeof window !== "undefined" ? window.location.search : ""
    const target = `/${nextLocale}${stripped || ""}${search}`
    router.push(target)
  }

  return (
    <div className="flex items-center gap-1" role="group" aria-label="Dil seçimi">
      {LOCALE_OPTIONS.map((opt) => {
        const active = currentLocale === opt.code
        return (
          <button
            key={opt.code}
            type="button"
            onClick={() => handleChange(opt.code)}
            aria-pressed={active}
            title={opt.name}
            className={`px-2 py-1 text-xs font-semibold rounded-xs border transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 ${
              active
                ? "bg-[#0e66c2] text-white border-[#0e66c2]"
                : "bg-white text-slate-700 border-slate-300 hover:bg-slate-50"
            }`}
          >
            {opt.label}
          </button>
        )
      })}
    </div>
  )
}
