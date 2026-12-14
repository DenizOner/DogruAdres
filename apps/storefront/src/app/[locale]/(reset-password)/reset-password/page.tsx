import { Card } from "@/components/atoms"
import { ProfilePasswordForm } from "@/components/molecules/ProfilePasswordForm/ProfilePasswordForm"
import type { Metadata } from "next"

export const metadata: Metadata = {
  title: "Yeni Şifre Belirle | DoğruAdres AI4B",
  description: "DoğruAdres AI4B hesabınız için yeni şifrenizi belirleyin",
  robots: { index: false, follow: false },
}

export default async function ResetPasswordPage({
  searchParams,
}: {
  searchParams: Promise<{ token: string }>
}) {
  const { token } = await searchParams

  return (
    <main
      id="main-content"
      tabIndex={-1}
      className="min-h-screen flex flex-col lg:flex-row bg-white text-slate-900 focus:outline-none"
    >
      {/* Sol Panel: DoğruAdres Kurumsal AI4B Marka Alanı */}
      <aside className="lg:w-5/12 bg-[#0e66c2] text-white p-8 lg:p-14 flex flex-col justify-between relative overflow-hidden">
        <div className="relative z-10">
          <div className="inline-flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-white text-[#0e66c2] flex items-center justify-center shadow-md">
              <svg className="w-6 h-6" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                <path d="M12 2C8.13 2 5 5.13 5 9c0 5.25 7 13 7 13s7-7.75 7-13c0-3.87-3.13-7-7-7zm-1 12.5l-3.5-3.5 1.41-1.41L11 11.67l5.09-5.09L17.5 8 11 14.5z" />
              </svg>
            </div>
            <div className="flex items-center gap-2">
              <span className="text-2xl font-bold tracking-tight text-white">DoğruAdres</span>
              <span className="px-2 py-0.5 text-xs font-semibold rounded bg-[#0b57a4] text-blue-50 uppercase tracking-wider border border-white/15">
                AI4B Portalı
              </span>
            </div>
          </div>

          <div className="mt-12 lg:mt-16">
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-white/10 border border-white/20 text-xs font-medium text-blue-50 mb-4">
              <span className="w-2 h-2 rounded-full bg-emerald-400" aria-hidden="true" />
              <span>Güvenli Şifre Yenileme</span>
            </div>
            <h1 className="text-3xl lg:text-4xl font-bold leading-tight tracking-tight text-white">
              Yeni şifrenizi belirleyin.
            </h1>
            <p className="mt-4 text-blue-100 text-sm lg:text-base leading-relaxed max-w-md">
              Hesap güvenliğiniz için güçlü bir şifre oluşturun. İşlem tamamlandığında yeni
              şifrenizle DoğruAdres AI4B portalına giriş yapabilirsiniz.
            </p>
          </div>
        </div>

        <div className="relative z-10 mt-10 pt-6 border-t border-white/15 flex items-center justify-between text-xs text-blue-100/90">
          <span>DoğruAdres Kapalı AI4B Oturumu</span>
          <span>© 2026 DoğruAdres</span>
        </div>
      </aside>

      {/* Sağ Panel: Yeni Şifre Formu */}
      <section className="lg:w-7/12 flex-1 bg-slate-50/60 flex items-center justify-center p-6 sm:p-10 lg:p-16">
        <Card className="w-full max-w-md p-8 sm:p-10 bg-white rounded-2xl shadow-sm border border-slate-200">
          <ProfilePasswordForm token={token} />
        </Card>
      </section>
    </main>
  )
}
