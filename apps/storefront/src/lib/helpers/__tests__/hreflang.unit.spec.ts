import { describe, expect, it } from 'bun:test';
import {
  getPublicSiteOrigin,
  resolveXDefaultLocale,
  SUPPORTED_STOREFRONT_LOCALES,
  toHreflang,
} from '../hreflang';

describe('hreflang Turkey defaults (#180)', () => {
  it('shares the only supported public locales with the middleware', () => {
    expect(SUPPORTED_STOREFRONT_LOCALES).toEqual(['tr', 'en', 'ar']);
  });

  it('normalizes only a trusted HTTP(S) origin for crawler URLs', () => {
    expect(getPublicSiteOrigin('https://store.example.invalid/')).toBe('https://store.example.invalid');
    expect(getPublicSiteOrigin('https://store.example.invalid')).toBe('https://store.example.invalid');
    expect(getPublicSiteOrigin('http://localhost:3000')).toBe('http://localhost:3000');
    expect(getPublicSiteOrigin('https://user:secret@store.example.invalid')).toBeNull();
    expect(getPublicSiteOrigin('https://store.example.invalid/path')).toBeNull();
    expect(getPublicSiteOrigin('javascript:alert(1)')).toBeNull();
    expect(getPublicSiteOrigin(undefined)).toBeNull();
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
});
