import { createHmac, timingSafeEqual } from 'node:crypto'
import { MAX_WEBHOOK_BYTES } from './constants.mjs'

export function verifyWebhookSignature(rawBody, signature, secret) {
  if (!Buffer.isBuffer(rawBody) || typeof secret !== 'string' || secret.length < 32) return false
  if (typeof signature !== 'string' || !/^sha256=[a-f0-9]{64}$/i.test(signature)) return false
  const expected = Buffer.from('sha256=' + createHmac('sha256', secret).update(rawBody).digest('hex'), 'utf8')
  const received = Buffer.from(signature, 'utf8')
  return expected.length === received.length && timingSafeEqual(expected, received)
}

export async function readRawBody(request, maxBytes = MAX_WEBHOOK_BYTES) {
  const chunks = []
  let size = 0
  for await (const chunk of request) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
    size += buffer.length
    if (size > maxBytes) throw Object.assign(new Error('Webhook payload too large'), { statusCode: 413 })
    chunks.push(buffer)
  }
  return Buffer.concat(chunks, size)
}
