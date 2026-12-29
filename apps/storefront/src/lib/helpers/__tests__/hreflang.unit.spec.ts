import { describe, expect, it } from '../../../../../../quality/testing/bun-test.mjs';
import {
  buildHreflangAlternates,
  getPublicSiteOrigin,
  resolveXDefaultLocale,
  SUPPORTED_STOREFRONT_LOCALES,
  toHreflang,
} from '../hreflang';

type DiagnosticScenarioDetails = Record<string, unknown>;
const reportTestContext = (details: DiagnosticScenarioDetails): void => {
  const diagnostics = (globalThis as typeof globalThis & { __DA_TEST_DIAGNOSTICS__?: { reportTestContext: (testContext: unknown, details: DiagnosticScenarioDetails) => unknown } }).__DA_TEST_DIAGNOSTICS__;
  if (typeof diagnostics?.reportTestContext !== "function") throw new Error("Shared test diagnostics adapter is not installed.");
  diagnostics.reportTestContext(null, details);
};
describe('hreflang and public crawler route contracts', () => {
  it('shares the only supported public locales with the middleware', () => {
    const expectedLocales = ["tr", "en", "ar"];
    const actualLocales = [...SUPPORTED_STOREFRONT_LOCALES];
    const matches = JSON.stringify(actualLocales) === JSON.stringify(expectedLocales);
    reportTestContext({
      scenario: { name: "Storefront and middleware public-locale parity", contract: "canonical locale set" },
      initialState: { localeSource: "shared storefront export", middlewareMustUseSameLocaleSet: true },
      inputData: { expectedLocales, actualSource: "SUPPORTED_STOREFRONT_LOCALES" },
      intermediateGateResults: [{ gate: "supported-locale-set", expected: expectedLocales, actual: actualLocales, status: matches ? "PASS" : "FAIL" }],
      expected: { supportedLocales: expectedLocales },
      actual: { supportedLocales: actualLocales, matches },
    });

    expect(SUPPORTED_STOREFRONT_LOCALES).toEqual(['tr', 'en', 'ar']);
  });

  it('normalizes only a trusted HTTP(S) origin for crawler URLs', () => {
    expect(getPublicSiteOrigin('https://store.example.invalid/')).toBe('https://store.example.invalid');
    expect(getPublicSiteOrigin('https://store.example.invalid')).toBe('https://store.example.invalid');
    expect(getPublicSiteOrigin('http://localhost:3000')).toBe('http://localhost:3000');
    expect(getPublicSiteOrigin('https://user:secret@store.example.invalid')).toBeNull();
    // Exercise the password check separately (username is empty in this URL).
    expect(getPublicSiteOrigin('https://:secret@store.example.invalid')).toBeNull();
    expect(getPublicSiteOrigin('https://store.example.invalid/path')).toBeNull();
    expect(getPublicSiteOrigin('https://store.example.invalid?campaign=private')).toBeNull();
    expect(getPublicSiteOrigin('https://store.example.invalid#fragment')).toBeNull();
    expect(getPublicSiteOrigin('javascript:alert(1)')).toBeNull();
    expect(getPublicSiteOrigin('not a valid URL')).toBeNull();
    expect(getPublicSiteOrigin('   ')).toBeNull();
    expect(getPublicSiteOrigin(undefined)).toBeNull();
  });
  it('serves only the approved localized welcome pages and excludes private routes', async () => {
    const originalBase = process.env.NEXT_PUBLIC_BASE_URL;

    try {
      process.env.NEXT_PUBLIC_BASE_URL = 'https://store.example.invalid/';

      const [robotsModule, sitemapModule] = await Promise.all([
        import('../../../app/robots'),
        import('../../../app/sitemap'),
      ]);

      const robots = robotsModule.default();
      expect(robots.sitemap).toBe('https://store.example.invalid/sitemap.xml');
      expect(robots.rules).toEqual([
        {
          userAgent: '*',
          allow: '/',
          disallow: [
            '/api/',
            '/personal',
            '/organization',
            '/platform',
            '/products',
            '/categories',
            '/collections',
            '/cart',
            '/checkout',
            '/order',
            '/sellers',
            '/user',
            '/tr/products',
            '/tr/categories',
            '/tr/collections',
            '/tr/cart',
            '/tr/checkout',
            '/tr/order',
            '/tr/sellers',
            '/tr/user',
            '/en/products',
            '/en/categories',
            '/en/collections',
            '/en/cart',
            '/en/checkout',
            '/en/order',
            '/en/sellers',
            '/en/user',
            '/ar/products',
            '/ar/categories',
            '/ar/collections',
            '/ar/cart',
            '/ar/checkout',
            '/ar/order',
            '/ar/sellers',
            '/ar/user',
          ],
        },
      ]);

      expect(sitemapModule.default()).toEqual([
        { url: 'https://store.example.invalid/tr' },
        { url: 'https://store.example.invalid/en' },
        { url: 'https://store.example.invalid/ar' },
      ]);

      // Invalid host configuration must fail closed rather than advertise
      // a broken or attacker-controlled crawler destination.
      process.env.NEXT_PUBLIC_BASE_URL = 'https://store.example.invalid/unexpected-path';
      expect(robotsModule.default().sitemap).toBeUndefined();
      expect(sitemapModule.default()).toEqual([]);
    } finally {
      if (originalBase === undefined) delete process.env.NEXT_PUBLIC_BASE_URL;
      else process.env.NEXT_PUBLIC_BASE_URL = originalBase;
    }
  });

  it('maps tr to tr-TR', () => {
    expect(toHreflang('tr')).toBe('tr-TR');
  });

  it('defaults x-default locale to tr when available or when locales list is empty', () => {
    expect(resolveXDefaultLocale(['en', 'tr', 'de'])).toBe('tr');
    expect(resolveXDefaultLocale([])).toBe('tr');
  });

  it('falls back to us/gb or first available locale when tr is absent', () => {
    expect(resolveXDefaultLocale(['de', 'us'])).toBe('us');
    expect(resolveXDefaultLocale(['de', 'fr'])).toBe('de');
  });

  it('normalizes trailing slashes in the public base URL for canonical and hreflang links', () => {
    const alternates = buildHreflangAlternates({
      baseUrl: 'https://store.example.invalid///',
      path: '/categories',
      locale: 'tr',
      locales: ['tr', 'us'],
    });

    expect(alternates.canonical).toBe('https://store.example.invalid/tr/categories');
    expect(alternates.languages['tr-TR']).toBe('https://store.example.invalid/tr/categories');
    expect(alternates.languages['en-US']).toBe('https://store.example.invalid/us/categories');
    expect(alternates.languages['x-default']).toBe('https://store.example.invalid/tr/categories');
  });
});
