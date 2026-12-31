import { stat } from 'node:fs/promises'

const sleep = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds))

/**
 * Wait until a shared append-only JSONL diagnostic sink stops changing.
 *
 * Bun's test workers may still be appending a large fixture record just after
 * the parent test process closes. Consumers must not parse a half-written
 * final record and turn a passing test command into a false infrastructure
 * failure.
 */
export async function waitForJsonlSinkIdle(filePath, {
  pollIntervalMs = 25,
  stableForMs = 150,
  timeoutMs = 4000
} = {}) {
  if (typeof filePath !== 'string' || !filePath.trim() ||
      !Number.isFinite(pollIntervalMs) || pollIntervalMs < 1 ||
      !Number.isFinite(stableForMs) || stableForMs < 1 ||
      !Number.isFinite(timeoutMs) || timeoutMs < stableForMs)
    throw new TypeError('Invalid JSONL sink stability options')

  const startedAt = Date.now()
  let previousFingerprint = null
  let stableSince = null

  while (Date.now() - startedAt < timeoutMs) {
    let fingerprint = null
    try {
      const details = await stat(filePath)
      fingerprint = String(details.size) + ':' + String(details.mtimeMs)
    } catch (error) {
      if (error?.code !== 'ENOENT') throw error
    }

    if (fingerprint && fingerprint === previousFingerprint) {
      stableSince ??= Date.now()
      if (Date.now() - stableSince >= stableForMs) {
        return {
          stable: true,
          sizeBytes: Number(fingerprint.split(':', 1)[0]),
          stableDurationMs: Date.now() - stableSince
        }
      }
    } else {
      previousFingerprint = fingerprint
      stableSince = fingerprint ? Date.now() : null
    }

    await sleep(pollIntervalMs)
  }

  throw new Error('JSONL diagnostic sink did not become stable before the bounded wait expired')
}
