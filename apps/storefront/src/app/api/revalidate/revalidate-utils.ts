import { createHash, timingSafeEqual } from 'node:crypto';
import { CACHE_TAGS } from '../../../lib/data/cache-tags';

// #172: Bound work BEFORE calling revalidateTag.
export const MAX_BODY_BYTES = 32 * 1024;
export const MAX_TAG_COUNT = 128;
export const MAX_TAG_BYTES = 256;

const BASE_TAGS = new Set<string>([
  CACHE_TAGS.products,
  CACHE_TAGS.offers,
  CACHE_TAGS.collections,
  CACHE_TAGS.categories,
]);

// Keep the dynamic families aligned with the existing CACHE_TAGS helpers.
// No wildcard or unrelated (person, session, cart, order) invalidation.
const SCOPED_PREFIXES = [
  CACHE_TAGS.product(''),
  CACHE_TAGS.productOffers(''),
  CACHE_TAGS.offer(''),
  CACHE_TAGS.collection(''),
  CACHE_TAGS.category(''),
].sort((a, b) => b.length - a.length);

const SAFE_CATALOG_SUFFIX = /^[\p{L}\p{N}][\p{L}\p{N}._~-]*$/u;

const sha256Digest = (value: string): Buffer =>
  createHash('sha256').update(value, 'utf8').digest();

/**
 * Constant-time shared-secret check (#377 / ASVS V11/V13) using fixed-length
 * SHA-256 digests so neither timing nor secret length leaks.
 */
export const isValidRevalidateSecret = (
  provided: string | null | undefined,
  expected: string | undefined
): boolean => {
  if (!provided || !expected) return false;
  return timingSafeEqual(sha256Digest(provided), sha256Digest(expected));
};

export const isAllowedCatalogTag = (tag: string): boolean => {
  if (BASE_TAGS.has(tag)) return true;
  const prefix = SCOPED_PREFIXES.find((candidate) => tag.startsWith(candidate));
  return !!prefix && SAFE_CATALOG_SUFFIX.test(tag.slice(prefix.length));
};

export const validateCatalogTags = (
  rawTags: unknown
): { ok: true; tags: string[] } | { ok: false; error: string } => {
  if (!Array.isArray(rawTags) || rawTags.length === 0) {
    return { ok: false, error: 'No valid tags provided' };
  }
  if (rawTags.length > MAX_TAG_COUNT) {
    return { ok: false, error: 'Too many tags' };
  }

  const tags: string[] = [];
  const seen = new Set<string>();
  for (const value of rawTags) {
    if (
      typeof value !== 'string' ||
      Buffer.byteLength(value, 'utf8') > MAX_TAG_BYTES ||
      !isAllowedCatalogTag(value)
    ) {
      return { ok: false, error: 'Invalid catalog tag' };
    }
    if (!seen.has(value)) {
      seen.add(value);
      tags.push(value);
    }
  }

  return { ok: true, tags };
};
