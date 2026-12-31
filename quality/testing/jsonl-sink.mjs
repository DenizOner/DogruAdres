import { open, stat } from 'node:fs/promises'

const sleep = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds))

/**
 * Wait for one append-only JSONL row to receive its newline terminator.
 *
 * A worker can append a large diagnostic JSON record after another worker has
 * already closed its test process. File size may pause between writes, so a
 * fixed quiescence interval is not proof that the row is complete.
 */
export async function waitForJsonlRecordCompletion(filePath, startOffset, {
  pollIntervalMs = 25,
  timeoutMs = 15000,
  maxRecordBytes = 512 * 1024
} = {}) {
  if (typeof filePath !== 'string' || !filePath.trim() ||
      !Number.isSafeInteger(startOffset) || startOffset < 0 ||
      !Number.isFinite(pollIntervalMs) || pollIntervalMs < 1 ||
      !Number.isFinite(timeoutMs) || timeoutMs < 1 ||
      !Number.isSafeInteger(maxRecordBytes) || maxRecordBytes < 1)
    throw new TypeError('Invalid JSONL record completion options')

  const handle = await open(filePath, 'r')
  const startedAt = Date.now()
  let position = startOffset
  const chunks = []
  let totalBytes = 0

  try {
    while (Date.now() - startedAt < timeoutMs) {
      const details = await handle.stat()
      const available = details.size - position

      if (available > 0) {
        const chunk = Buffer.allocUnsafe(Math.min(available, 16 * 1024))
        const { bytesRead } = await handle.read(chunk, 0, chunk.length, position)

        if (bytesRead > 0) {
          position += bytesRead
          const data = chunk.subarray(0, bytesRead)
          const newlineIndex = data.indexOf(0x0a)

          if (newlineIndex >= 0) {
            const row = Buffer.concat(
              [...chunks, data.subarray(0, newlineIndex)],
              totalBytes + newlineIndex
            ).toString('utf8').replace(/\r$/, '')

            try {
              JSON.parse(row)
            } catch (error) {
              throw new Error(
                'JSONL diagnostic row received a newline but is still invalid JSON',
                { cause:error }
              )
            }

            return {
              complete: true,
              startOffset,
              endOffset: position - bytesRead + newlineIndex + 1,
              recordBytes: Buffer.byteLength(row, 'utf8')
            }
          }

          chunks.push(data)
          totalBytes += bytesRead
          if (totalBytes > maxRecordBytes) {
            throw new Error('Incomplete JSONL diagnostic record exceeded the safe record-size limit')
          }
        }
      }

      await sleep(pollIntervalMs)
    }

    throw new Error('JSONL diagnostic record did not receive its newline terminator before timeout')
  } finally {
    await handle.close()
  }
}

/**
 * Wait until the append-only diagnostic file has the same size and mtime for
 * a bounded stability window. A stable window is followed by a second stat
 * in the collector so writes that overlap parsing are detected as well.
 */
export async function waitForJsonlSinkIdle(filePath, {
  pollIntervalMs = 25,
  stableForMs = 200,
  timeoutMs = 15000
} = {}) {
  if (typeof filePath !== 'string' || !filePath.trim() ||
      !Number.isFinite(pollIntervalMs) || pollIntervalMs < 1 ||
      !Number.isFinite(stableForMs) || stableForMs < 1 ||
      !Number.isFinite(timeoutMs) || timeoutMs < stableForMs)
    throw new TypeError('Invalid JSONL sink idle options')

  const startedAt = Date.now()
  let previousFingerprint = null
  let stableSince = null
  let previousStat = null

  while (Date.now() - startedAt < timeoutMs) {
    let current
    try {
      current = await stat(filePath)
    } catch (error) {
      if (error?.code !== 'ENOENT') throw error
      await sleep(pollIntervalMs)
      continue
    }

    const fingerprint = String(current.size) + ':' + String(current.mtimeMs)
    if (fingerprint === previousFingerprint) {
      stableSince ??= Date.now()
      if (Date.now() - stableSince >= stableForMs) {
        return {
          stable:true,
          sizeBytes:current.size,
          modifiedAtMs:current.mtimeMs,
          stableDurationMs:Date.now() - stableSince
        }
      }
    } else {
      previousFingerprint = fingerprint
      previousStat = current
      stableSince = Date.now()
    }

    await sleep(pollIntervalMs)
  }

  const error = new Error('JSONL diagnostic sink did not become idle before timeout')
  error.code = 'DA_JSONL_SINK_IDLE_TIMEOUT'
  error.details = {
    previousSizeBytes:previousStat?.size ?? null,
    previousModifiedAtMs:previousStat?.mtimeMs ?? null,
    observedForMs:Date.now() - startedAt,
    stableForMs
  }
  throw error
}
