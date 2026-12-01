export type SupportedLocale = "tr" | "en" | "ar"

export interface StorefrontDictionary {
  localeLabel: string
  login: string
  register: string
  themeLabel: string
  themeSystem: string
  themeLight: string
  themeDark: string
  countryLabel: string
}

const DICTIONARIES: Record<SupportedLocale, StorefrontDictionary> = {
  tr: {
    localeLabel: "Dil seçimi",
    login: "Giriş Yap",
    register: "Kayıt Ol",
    themeLabel: "Görünüm teması",
    themeSystem: "Sistem",
    themeLight: "Açık",
    themeDark: "Koyu",
    countryLabel: "Ülke / Bölge",
  },
  en: {
    localeLabel: "Language",
    login: "Sign In",
    register: "Register",
    themeLabel: "Theme",
    themeSystem: "System",
    themeLight: "Light",
    themeDark: "Dark",
    countryLabel: "Country / Region",
  },
  ar: {
    localeLabel: "اختيار اللغة",
    login: "تسجيل الدخول",
    register: "إنشاء حساب",
    themeLabel: "المظهر",
    themeSystem: "النظام",
    themeLight: "فاتح",
    themeDark: "داكن",
    countryLabel: "الدولة / المنطقة",
  },
}

export function normalizeLocale(locale?: string): SupportedLocale {
  const code = (locale || "tr").trim().toLowerCase()
  if (code === "en" || code === "ar") return code
  return "tr"
}

export function getDictionary(locale?: string): StorefrontDictionary {
  return DICTIONARIES[normalizeLocale(locale)]
}
