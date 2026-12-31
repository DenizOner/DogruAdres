import { createReadStream } from 'node:fs'
import { stat } from 'node:fs/promises'
import {
  waitForJsonlRecordCompletion,
  waitForJsonlSinkIdle
} from './jsonl-sink.mjs'

function createAggregationError(message, code, details, cause) {
  const error = new Error(message, cause ? { cause } : undefined)
  error.code = code
  error.details = details
  return error
}

function consumeRecord(rawLine, lineNumber, startOffset, state, maxRecordBytes) {
  let line = rawLine
  if (line.at(-1) === 0x0d) line = line.subarray(0, -1)

  if (line.length > maxRecordBytes) {
    throw createAggregationError(
      'Diagnostic JSONL record exceeded the safe record-size limit',
      'DA_JSONL_RECORD_TOO_LARGE',
      { lineNumber, startOffset, recordBytes: line.length, maxRecordBytes }
    )
  }
  if (line.length === 0) return

  let record
  try {
    record = JSON.parse(line.toString('utf8'))
  } catch (cause) {
    throw createAggregationError(
      'A newline-terminated diagnostic JSONL record is invalid JSON',
      'DA_JSONL_CORRUPT',
      { lineNumber, startOffset, recordBytes: line.length },
      cause
    )
  }

  state.totalRecords++

  if (record.event === 'GATE_RESULT') {
    state.gateEvidenceCount++
    if (record.status === 'FAIL') state.failedGateCount++
    state.gateEvidence.push(record)
    if (state.gateEvidence.length > 500) state.gateEvidence.shift()
  } else if (record.event === 'TEST_FIXTURE_BINDINGS' &&
             record.testId === state.testId &&
             record.phase === 'SCRIPT_FIXTURE_DECLARATION') {
    state.scriptFixtureCapturePoints++
    for (const [name, binding] of Object.entries(record.capturedBindings || {})) {
      if (binding && binding.available === true) state.scriptFixtureBindings[name] = binding
    }
    state.scriptFixtureCheckpoints.push({
      sourceLine:record.sourceLine ?? null,
      captureId:record.captureId ?? null,
      capturedBindings:record.capturedBindings || {},
      unavailableBindings:record.unavailableBindings || []
    })
    if (state.scriptFixtureCheckpoints.length > 100) state.scriptFixtureCheckpoints.shift()
  } else if (record.event === 'BUN_RUNTIME_START' && record.runtime) {
    state.childRuntime = record.runtime
  } else if (record.event === 'RUN_START' && !state.childRuntime) {
    state.childRuntime = record.initialState ?? null
  }
}

async function readDiagnosticSnapshot(filePath, testId, maxRecordBytes) {
  const state = {
    testId,
    gateEvidence:[],
    gateEvidenceCount:0,
    failedGateCount:0,
    scriptFixtureCapturePoints:0,
    scriptFixtureBindings:{},
    scriptFixtureCheckpoints:[],
    childRuntime:null,
    totalRecords:0
  }

  let pending = Buffer.alloc(0)
  let byteOffset = 0
  let lineNumber = 0

  for await (const chunk of createReadStream(filePath)) {
    // Keep the exact byte offset of the trailing incomplete row. The previous
    // readline-based calculation could drift when line endings were normalized.
    const data = pending.length ? Buffer.concat([pending, chunk]) : chunk
    let cursor = 0

    while (true) {
      const newlineIndex = data.indexOf(0x0a, cursor)
      if (newlineIndex < 0) break

      lineNumber++
      const line = data.subarray(cursor, newlineIndex)
      consumeRecord(line, lineNumber, byteOffset + cursor, state, maxRecordBytes)
      cursor = newlineIndex + 1
    }

    pending = Buffer.from(data.subarray(cursor))
    byteOffset += cursor

    if (pending.length > maxRecordBytes) {
      throw createAggregationError(
        'Incomplete diagnostic JSONL record exceeded the safe record-size limit',
        'DA_JSONL_RECORD_TOO_LARGE',
        {
          lineNumber:lineNumber + 1,
          startOffset:byteOffset,
          observedBytes:pending.length,
          maxRecordBytes
        }
      )
    }
  }

  if (pending.length > 0) {
    let parseError = null
    try {
      JSON.parse(pending.toString('utf8'))
    } catch (error) {
      parseError = error.message
    }

    return {
      state,
      incomplete:{
        lineNumber:lineNumber + 1,
        startOffset:byteOffset,
        observedBytes:pending.length,
        parseError
      }
    }
  }

  return { state, incomplete:null }
}

/**
 * Collect a runner's append-only JSONL evidence without mistaking an active
 * final write for permanent corruption.
 *
 * Test workers can finish a large record after the child process has closed
 * its output streams. The collector therefore waits for a stable file view,
 * completes every trailing partial row it encounters, and re-reads the file.
 * Completed malformed rows remain hard failures.
 */
export async function collectDiagnosticEvidence(filePath, testId, {
  maxRecoveryAttempts = 32,
  recoveryTimeoutMs = 45000,
  pollIntervalMs = 25,
  stableForMs = 200,
  maxRecordBytes = 1024 * 1024
} = {}) {
  if (typeof filePath !== 'string' || !filePath.trim() ||
      typeof testId !== 'string' && testId != null ||
      !Number.isSafeInteger(maxRecoveryAttempts) || maxRecoveryAttempts < 0 ||
      !Number.isFinite(recoveryTimeoutMs) || recoveryTimeoutMs < 1 ||
      !Number.isFinite(pollIntervalMs) || pollIntervalMs < 1 ||
      !Number.isFinite(stableForMs) || stableForMs < 1 ||
      !Number.isSafeInteger(maxRecordBytes) || maxRecordBytes < 1) {
    throw new TypeError('Invalid diagnostic aggregation options')
  }

  const startedAt = Date.now()
  const deadline = startedAt + recoveryTimeoutMs
  let recoveredRows = 0
  let recoveryWaitMs = 0
  let stabilityWaitMs = 0
  const recoveryAttempts = []

  while (true) {
    const remainingBeforeIdle = deadline - Date.now()
    if (remainingBeforeIdle <= 0) {
      throw createAggregationError(
        'Diagnostic JSONL aggregation did not settle before its overall timeout',
        'DA_JSONL_RECOVERY_TIMEOUT',
        { recoveredRows, recoveryWaitMs, stabilityWaitMs, recoveryAttempts }
      )
    }

    const idleStartedAt = Date.now()
    const idle = await waitForJsonlSinkIdle(filePath, {
      pollIntervalMs,
      stableForMs,
      timeoutMs:remainingBeforeIdle
    })
    stabilityWaitMs += Date.now() - idleStartedAt

    const snapshot = await readDiagnosticSnapshot(filePath, testId, maxRecordBytes)

    if (snapshot.incomplete) {
      if (recoveredRows >= maxRecoveryAttempts) {
        throw createAggregationError(
          'Diagnostic JSONL aggregation exceeded its incomplete-row recovery limit',
          'DA_JSONL_RECOVERY_LIMIT',
          { ...snapshot.incomplete, recoveredRows, maxRecoveryAttempts, recoveryAttempts }
        )
      }

      const remaining = deadline - Date.now()
      if (remaining <= 0) {
        throw createAggregationError(
          'Diagnostic JSONL row did not complete before the overall timeout',
          'DA_JSONL_RECOVERY_TIMEOUT',
          { ...snapshot.incomplete, recoveredRows, recoveryWaitMs, recoveryAttempts }
        )
      }

      const waitStartedAt = Date.now()
      let completion
      try {
        completion = await waitForJsonlRecordCompletion(
          filePath,
          snapshot.incomplete.startOffset,
          {
            pollIntervalMs,
            timeoutMs:remaining,
            maxRecordBytes
          }
        )
      } catch (cause) {
        throw createAggregationError(
          'Diagnostic JSONL writer did not complete the trailing row safely',
          cause?.code || 'DA_JSONL_RECORD_COMPLETION_FAILED',
          {
            ...snapshot.incomplete,
            recoveredRows,
            recoveryWaitMs,
            recoveryAttempts
          },
          cause
        )
      }

      const waitedMs = Date.now() - waitStartedAt
      recoveryWaitMs += waitedMs
      recoveredRows++

      const attempt = {
        attempt:recoveredRows,
        lineNumber:snapshot.incomplete.lineNumber,
        startOffset:snapshot.incomplete.startOffset,
        observedBytes:snapshot.incomplete.observedBytes,
        completedRecordBytes:completion.recordBytes,
        waitedMs,
        totalElapsedMs:Date.now() - startedAt
      }
      recoveryAttempts.push(attempt)

      // Emit a compact, secret-free trace to the workflow log. Do not append
      // this message to the same file whose writer race is being diagnosed.
      process.stderr.write('[DA_JSONL_RECOVERY] ' + JSON.stringify(attempt) + '\n')
      continue
    }

    // Detect appends that began while the read stream was consuming the file.
    const finalStat = await stat(filePath)
    if (finalStat.size !== idle.sizeBytes || finalStat.mtimeMs !== idle.modifiedAtMs) {
      continue
    }

    return {
      ...snapshot.state,
      aggregation:{
        recoveredRows,
        recoveryWaitMs,
        stabilityWaitMs,
        totalElapsedMs:Date.now() - startedAt,
        totalRecords:snapshot.state.totalRecords,
        recoveryAttempts
      }
    }
  }
}
