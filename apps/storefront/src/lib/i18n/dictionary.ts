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
  lockTitle: string
  lockHeading: string
  lockSubtitle: string
  lockPasswordLabel: string
  lockUnlockBtn: string
  lockLogoutPrompt: string
  lockLogoutBtn: string
}

const DICTIONARIES: Record<SupportedLocale, StorefrontDictionary> = {
  tr: {
    localeLabel: "Dil seçimi",
    login: "Giriş Yap",
    register: "Hesap Oluştur",
    themeLabel: "Görünüm teması",
    themeSystem: "Sistem",
    themeLight: "Açık",
    themeDark: "Koyu",
    countryLabel: "Ülke / Bölge",
    lockTitle: "Oturum Kilidi",
    lockHeading: "Kilidi Aç",
    lockSubtitle: "Kaldığınız sayfaya dönmek için parolanızı girin.",
    lockPasswordLabel: "Parola",
    lockUnlockBtn: "Kilidi Aç ve Devam Et",
    lockLogoutPrompt: "Farklı bir hesapla mı devam edeceksiniz?",
    lockLogoutBtn: "Çıkış Yap",
  },
  en: {
    localeLabel: "Language",
    login: "Sign In",
    register: "Create Account",
    themeLabel: "Theme",
    themeSystem: "System",
    themeLight: "Light",
    themeDark: "Dark",
    countryLabel: "Country / Region",
    lockTitle: "Session Lock",
    lockHeading: "Unlock Session",
    lockSubtitle: "Enter your password to return to where you left off.",
    lockPasswordLabel: "Password",
    lockUnlockBtn: "Unlock and Continue",
    lockLogoutPrompt: "Want to sign in with a different account?",
    lockLogoutBtn: "Sign Out",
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
    lockTitle: "قفل الجلسة",
    lockHeading: "فتح الجلسة",
    lockSubtitle: "أدخل كلمة المرور للعودة إلى حيث توقفت.",
    lockPasswordLabel: "كلمة المرور",
    lockUnlockBtn: "فتح والمتابعة",
    lockLogoutPrompt: "هل تريد تسجيل الدخول بحساب آخر؟",
    lockLogoutBtn: "تسجيل الخروج",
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
