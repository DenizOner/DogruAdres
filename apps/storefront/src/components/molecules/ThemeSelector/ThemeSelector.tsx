"use client"

import { useEffect, useState } from "react"
import { useParams } from "next/navigation"
import { getDictionary } from "@/lib/i18n/dictionary"

export type ThemeMode = "system" | "light" | "dark"

const STORAGE_KEY = "da_theme_mode"

export function resolveTheme(mode: ThemeMode, prefersDark: boolean): "light" | "dark" {
  if (mode === "light" || mode === "dark") return mode
  return prefersDark ? "dark" : "light"
}

function applyThemeToDocument(mode: ThemeMode) {
  if (typeof document === "undefined" || typeof window === "undefined") return
  const prefersDark =
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-color-scheme: dark)").matches
  const resolved = resolveTheme(mode, prefersDark)
  document.documentElement.classList.toggle("dark", resolved === "dark")
  document.documentElement.setAttribute("data-theme", resolved)
  document.documentElement.setAttribute("data-theme-mode", mode)
}

export function ThemeSelector() {
  const params = useParams<{ locale?: string }>()
  const dict = getDictionary(params?.locale)
  const [mode, setMode] = useState<ThemeMode>("system")

  useEffect(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEY)
      if (saved === "system" || saved === "light" || saved === "dark") {
        setMode(saved)
        applyThemeToDocument(saved)
        return
      }
    } catch {}
    applyThemeToDocument("system")
  }, [])

  useEffect(() => {
    applyThemeToDocument(mode)
    if (mode !== "system" || typeof window === "undefined" || typeof window.matchMedia !== "function") {
      return
    }
    const mq = window.matchMedia("(prefers-color-scheme: dark)")
    const onChange = () => applyThemeToDocument("system")
    mq.addEventListener?.("change", onChange)
    return () => mq.removeEventListener?.("change", onChange)
  }, [mode])

  const handleSelect = (next: ThemeMode) => {
    setMode(next)
    try {
      localStorage.setItem(STORAGE_KEY, next)
    } catch {}
    applyThemeToDocument(next)
  }

  const options: ReadonlyArray<{ value: ThemeMode; label: string }> = [
    { value: "system", label: dict.themeSystem },
    { value: "light", label: dict.themeLight },
    { value: "dark", label: dict.themeDark },
  ]

  return (
    <div className="flex items-center gap-1" role="group" aria-label={dict.themeLabel} data-testid="theme-selector">
      {options.map((opt) => {
        const active = mode === opt.value
        return (
          <button
            key={opt.value}
            type="button"
            onClick={() => handleSelect(opt.value)}
            aria-pressed={active}
            className={`px-2 py-1 text-xs font-medium rounded-xs border transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 ${
              active
                ? "bg-slate-800 text-white border-slate-800"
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
