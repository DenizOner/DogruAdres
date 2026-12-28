import { describe, expect, it } from '../../../../../../../quality/testing/bun-test.mjs';
import {
  isAllowedCatalogTag,
  isValidRevalidateSecret,
  MAX_TAG_BYTES,
  MAX_TAG_COUNT,
  validateCatalogTags,
} from '../revalidate-utils';

describe('revalidate-utils (#377 / #172 ASVS security)', () => {
  describe('isValidRevalidateSecret', () => {
    it('accepts exact matching secret', () => {
      expect(isValidRevalidateSecret('secret-abc-123', 'secret-abc-123')).toBe(true);
    });

    it('rejects mismatched, empty, null, or different-length secrets', () => {
      expect(isValidRevalidateSecret('secret-abc-124', 'secret-abc-123')).toBe(false);
      expect(isValidRevalidateSecret('short', 'secret-abc-123')).toBe(false);
      expect(isValidRevalidateSecret('', 'secret-abc-123')).toBe(false);
      expect(isValidRevalidateSecret(null, 'secret-abc-123')).toBe(false);
      expect(isValidRevalidateSecret('secret-abc-123', undefined)).toBe(false);
    });
  });

  describe('validateCatalogTags', () => {
    it('accepts valid base and scoped catalog tags and deduplicates repeats', () => {
      const result = validateCatalogTags([
        'products',
        'product-brake-pad',
        'products',
        'offer-off_123',
      ]);
      expect(result).toEqual({
        ok: true,
        tags: ['products', 'product-brake-pad', 'offer-off_123'],
      });
    });

    it('rejects non-catalog, wildcard, traversal, or unrelated session/order tags', () => {
      for (const bad of [
        '*',
        'orders',
        'person-1',
        'session-1',
        'product-../etc',
        'product-',
        'offer-a/b',
      ]) {
        expect(isAllowedCatalogTag(bad)).toBe(false);
        expect(validateCatalogTags([bad])).toEqual({
          ok: false,
          error: 'Invalid catalog tag',
        });
      }
    });

    it('rejects empty, non-array, oversized tag lists, and oversized tag names', () => {
      expect(validateCatalogTags([])).toEqual({ ok: false, error: 'No valid tags provided' });
      expect(validateCatalogTags('products')).toEqual({ ok: false, error: 'No valid tags provided' });
      const tooMany = Array.from({ length: MAX_TAG_COUNT + 1 }, (_, i) => `product-item-${i}`);
      expect(validateCatalogTags(tooMany)).toEqual({ ok: false, error: 'Too many tags' });
      const tooLongTag = `product-${'a'.repeat(MAX_TAG_BYTES)}`;
      expect(validateCatalogTags([tooLongTag])).toEqual({
        ok: false,
        error: 'Invalid catalog tag',
      });
    });
  });
});
