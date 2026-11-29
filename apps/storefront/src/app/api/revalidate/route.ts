import { revalidateTag } from 'next/cache';
import { NextRequest, NextResponse } from 'next/server';
import {
  isValidRevalidateSecret,
  MAX_BODY_BYTES,
  validateCatalogTags,
} from './revalidate-utils';

export const runtime = 'nodejs';

const reject = (status: number, error: string) =>
  NextResponse.json(
    { revalidated: false, error },
    { status, headers: { 'Cache-Control': 'no-store' } }
  );

// Do not use request.json(): it buffers unbounded attacker-controlled bodies.
const readBoundedJson = async (request: NextRequest): Promise<unknown> => {
  const length = request.headers.get('content-length');
  if (length && /^\d+$/.test(length) && Number(length) > MAX_BODY_BYTES) {
    throw new Error('too-large');
  }
  if (!request.body) throw new Error('invalid-json');

  const reader = request.body.getReader();
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let received = 0;
  let text = '';

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      received += value.byteLength;
      if (received > MAX_BODY_BYTES) {
        await reader.cancel().catch(() => undefined);
        throw new Error('too-large');
      }
      text += decoder.decode(value, { stream: true });
    }
    text += decoder.decode();
    return JSON.parse(text) as unknown;
  } catch (error) {
    if (error instanceof Error && error.message === 'too-large') throw error;
    throw new Error('invalid-json');
  } finally {
    reader.releaseLock();
  }
};

export async function POST(request: NextRequest) {
  const secret = process.env.REVALIDATE_SECRET;
  if (!secret) return reject(500, 'REVALIDATE_SECRET not configured');
  if (!isValidRevalidateSecret(request.headers.get('x-revalidate-secret'), secret)) {
    return reject(401, 'Unauthorized');
  }

  let payload: unknown;
  try {
    payload = await readBoundedJson(request);
  } catch (error) {
    return error instanceof Error && error.message === 'too-large'
      ? reject(413, 'Request body too large')
      : reject(400, 'Invalid JSON body');
  }

  if (!payload || typeof payload !== 'object' || !('tags' in payload)) {
    return reject(400, 'No valid tags provided');
  }

  // Fully validate before doing even one cache mutation.
  const validated = validateCatalogTags(payload.tags);
  if (!validated.ok) {
    return reject(400, validated.error);
  }

  for (const tag of validated.tags) {
    revalidateTag(tag);
  }

  return NextResponse.json(
    { revalidated: true, tags: validated.tags },
    { headers: { 'Cache-Control': 'no-store' } }
  );
}
