import { describe, expect, it } from 'bun:test';
import {
  buildHreflangAlternates,
  resolveXDefaultLocale,
  toHreflang,
} from '../hreflang';

describe('hreflang Turkey defaults (#180)', () => {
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
