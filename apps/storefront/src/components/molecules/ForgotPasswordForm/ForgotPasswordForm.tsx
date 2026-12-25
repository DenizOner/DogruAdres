'use client';

import { useState } from 'react';
import { zodResolver } from '@hookform/resolvers/zod';
import { FieldError, FormProvider, useForm, useFormContext } from 'react-hook-form';

import { Button } from '@/components/atoms/Button/Button';
import { LabeledInput } from '@/components/cells/LabeledInput/LabeledInput';
import LocalizedClientLink from '@/components/molecules/LocalizedLink/LocalizedLink';
import { sendResetPasswordEmail } from '@/lib/data/customer-password-reset';

import { ForgotPasswordFormData, forgotPasswordSchema } from './schema';

export const ForgotPasswordForm = () => {
  const methods = useForm<ForgotPasswordFormData>({
    resolver: zodResolver(forgotPasswordSchema),
    defaultValues: {
      email: '',
    },
  });

  return (
    <FormProvider {...methods}>
      <Form />
    </FormProvider>
  );
};

const Form = () => {
  const [errorMessage, setErrorMessage] = useState('');
  const [statusMessage, setStatusMessage] = useState('');
  const {
    handleSubmit,
    register,
    formState: { errors, isSubmitting },
    reset,
  } = useFormContext<ForgotPasswordFormData>();

  const submit = async (data: ForgotPasswordFormData) => {
    if (!data.email) return;
    setErrorMessage('');
    setStatusMessage('');

    try {
      const result = await sendResetPasswordEmail(data.email);

      if (!result.success) {
        setErrorMessage(result.error || 'Bir hata oluştu. Lütfen tekrar deneyin.');
        return;
      }

      reset({ email: '' });
      setStatusMessage(
        `Şifre sıfırlama talebi alındı. ${data.email} adresiyle kayıtlı bir hesabınız varsa, 15 dakika geçerli sıfırlama bağlantısı e-posta adresinize gönderilecektir. Lütfen gelen kutunuzu ve spam klasörünüzü kontrol edin.`
      );
    } catch {
      setErrorMessage('Bağlantı kurulamadı. Lütfen internet bağlantınızı kontrol edip tekrar deneyin.');
    }
  };

  return (
    <main
      id="main-content"
      tabIndex={-1}
      className="min-h-screen flex flex-col lg:flex-row bg-white text-slate-900 focus:outline-none"
    >
      {/* Sol Panel: DoğruAdres Kurumsal AI4B Marka Alanı */}
      <aside className="lg:w-5/12 bg-[#0e66c2] text-white p-8 lg:p-14 flex flex-col justify-between relative overflow-hidden">
        <div className="relative z-10">
          <LocalizedClientLink
            href=""
            className="inline-flex items-center gap-3 rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-offset-2 focus-visible:ring-offset-[#0e66c2]"
            aria-label="DoğruAdres Ana Sayfa"
          >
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
          </LocalizedClientLink>

          <div className="mt-12 lg:mt-16">
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-white/10 border border-white/20 text-xs font-medium text-blue-50 mb-4">
              <span className="w-2 h-2 rounded-full bg-emerald-400" aria-hidden="true" />
              <span>Güvenli Hesap Kurtarma</span>
            </div>
            <h1 className="text-3xl lg:text-4xl font-bold leading-tight tracking-tight text-white">
              Şifrenizi güvenle sıfırlayın.
            </h1>
            <p className="mt-4 text-blue-100 text-sm lg:text-base leading-relaxed max-w-md">
              DoğruAdres kurumsal hesabınıza kayıtlı e-posta adresinizi girin; tek kullanımlık
              şifre sıfırlama bağlantısını hemen adresinize iletelim.
            </p>
          </div>
        </div>

        <div className="relative z-10 mt-10 pt-6 border-t border-white/15 flex items-center justify-between text-xs text-blue-100/90">
          <span>DoğruAdres Kapalı AI4B Oturumu</span>
          <span>© 2026 DoğruAdres</span>
        </div>
      </aside>

      {/* Sağ Panel: Şifre Sıfırlama Talebi Formu */}
      <section className="lg:w-7/12 flex-1 bg-slate-50/60 flex items-center justify-center p-6 sm:p-10 lg:p-16">
        <div
          className="w-full max-w-md bg-white rounded-2xl shadow-sm border border-slate-200 p-8 sm:p-10"
          data-testid="forgot-password-form-container"
        >
          <div className="mb-8">
            <span className="text-xs font-semibold uppercase tracking-wider text-[#0e66c2]">
              Kurumsal AI4B Oturumu
            </span>
            <h2 className="mt-1 text-2xl sm:text-3xl font-bold text-slate-900 tracking-tight">
              Şifremi Unuttum
            </h2>
            <p className="mt-2 text-sm text-slate-600">
              Kayıt olurken kullandığınız e-posta adresini girin; size şifre sıfırlama bağlantısı
              gönderelim.
            </p>
          </div>

          {errorMessage && (
            <div
              role="alert"
              className="mb-5 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm font-medium text-red-800"
            >
              {errorMessage}
            </div>
          )}

          {statusMessage && (
            <div
              role="status"
              aria-live="polite"
              className="mb-5 rounded-lg border border-blue-200 bg-blue-50 px-4 py-3 text-sm font-medium text-blue-900"
            >
              {statusMessage}
            </div>
          )}

          <form
            onSubmit={handleSubmit(submit)}
            className="space-y-5"
            data-testid="forgot-password-form"
          >
            <div>
              <LabeledInput
                label="E-posta Adresi"
                type="email"
                autoComplete="email"
                placeholder="ornek@sirketiniz.com"
                error={errors.email as FieldError}
                data-testid="forgot-password-email-input"
                {...register('email')}
              />
            </div>

            <div className="pt-2 space-y-3">
              <Button
                type="submit"
                disabled={isSubmitting}
                data-testid="forgot-password-submit-button"
                className="w-full rounded-lg bg-[#0e66c2] px-4 py-2.5 text-sm font-semibold text-white shadow-sm hover:bg-[#0b57a4] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0e66c2] focus-visible:ring-offset-2 disabled:opacity-60 disabled:cursor-not-allowed transition-colors"
              >
                {isSubmitting ? 'Gönderiliyor…' : 'Sıfırlama Bağlantısı Gönder'}
              </Button>

              <LocalizedClientLink
                href="/login"
                className="flex w-full items-center justify-center rounded-lg border border-slate-300 bg-white px-4 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0e66c2] focus-visible:ring-offset-2 transition-colors"
                data-testid="forgot-password-back-to-login-link"
              >
                Giriş Sayfasına Dön
              </LocalizedClientLink>
            </div>
          </form>
        </div>
      </section>
    </main>
  );
};
