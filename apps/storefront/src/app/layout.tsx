import type { Metadata } from 'next';

import './globals.css';

import { Toaster } from '@medusajs/ui';

import { HtmlLangSetter } from '@/components/atoms/HtmlLangSetter/HtmlLangSetter';
import { retrieveCart } from '@/lib/data/cart';
import {
  APPROVED_SITE_DESCRIPTION,
  APPROVED_SITE_NAME
} from '@/lib/helpers/brand-metadata';

import { Providers } from './providers';

export const metadata: Metadata = {
  title: {
    template: `%s | ${APPROVED_SITE_NAME}`,
    default: APPROVED_SITE_NAME
  },
  description: APPROVED_SITE_DESCRIPTION,
  metadataBase: new URL(process.env.NEXT_PUBLIC_BASE_URL || 'http://localhost:3000')
};

export default async function RootLayout({
  children
}: Readonly<{
  children: React.ReactNode;
}>) {
  const cart = await retrieveCart();

  // default lang/dir updated by HtmlLangSetter
  const htmlLang = 'tr';

  return (
    <html
      lang={htmlLang}
      dir="ltr"
      className=""
    >
      <body className="relative bg-primary text-secondary antialiased">
        <HtmlLangSetter />
        <Providers cart={cart}>{children}</Providers>
        <Toaster position="top-right" />
      </body>
    </html>
  );
}
