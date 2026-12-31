import { open } from 'node:fs/promises'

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
