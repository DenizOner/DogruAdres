import { createTrustedOperatorRegistry, verifySignedManifest, verifyRuntimeEnvironmentOwnership, type PinnedOperatorApproval, type RuntimeResourceAdapter, type SignedTaskManifest, type PathSecurityInspection, type TrustedOperatorRegistry } from "./manifest-and-env"
import { redactSensitiveData, verifyPathEffectiveSecurity, type AtomicNonceStore } from "./audit-chain"


export interface CheckpointPrincipal {
  readonly label: "A" | "B"
  userId?: string
  authIdentityId?: string
  personId?: string
  bindingCreated?: boolean
}

export interface PartialRecoveryCheckpoint {
  readonly checkpointVersion: string
  readonly startedAt: string
  readonly targetDatabase: string
  status: "in_progress" | "failed" | "completed" | "indeterminate"
  completedSteps: string[]
  error?: string
  principals: CheckpointPrincipal[]
}

export interface CheckpointStorageAdapter {
  exists(filepath: string): Promise<boolean>
  read(filepath: string): Promise<string>
  atomicWrite(filepath: string, content: string): Promise<void>
  createExclusive(filepath: string, content: string): Promise<void>
}

/**
 * Real durable filesystem checkpoint adapter:
 * - Uses exclusive flag 'wx' with restricted mode 0o600 on temp file.
 * - Flushes file to disk with fsync (fileHandle.sync()) before rename.
 * - Atomically renames over destination.
 */
export class FilesystemDurableCheckpointAdapter implements CheckpointStorageAdapter {
  async exists(filepath: string): Promise<boolean> {
    try {
      const { access } = await import("node:fs/promises")
      await access(filepath)
      return true
    } catch (err: unknown) {
      if ((err as NodeJS.ErrnoException).code === "ENOENT") return false
      throw err
    }
  }

  async read(filepath: string): Promise<string> {
    const { readFile } = await import("node:fs/promises")
    return readFile(filepath, "utf8")
  }

  /**
   * Exclusive non-clobber reservation:
   * Uses O_CREAT | O_EXCL (flag "wx") directly on the target destination file.
   * If the file already exists or another process creates it concurrently,
   * the OS kernel atomically fails with EEXIST, guaranteeing race-free reservation.
   *
   * Platform security & durability notes:
   * - Mode 0o600 sets POSIX permissions; Windows NTFS ignores POSIX mode bits without
   *   Cygwin/WSL. Real Windows access control MUST be verified through SecurityEnvironmentAdapter.
   * - handle.sync() flushes file data/inodes, but parent directory directory-entry metadata
   *   requires OS-specific directory sync.
   * - Cross-system atomicity between local filesystem checkpoints and PostgreSQL cannot be
   *   proven without a two-phase protocol; unverified crash windows must be treated as INDETERMINATE.
   */
  async createExclusive(filepath: string, content: string): Promise<void> {
    const { open } = await import("node:fs/promises")
    let handle
    try {
      handle = await open(filepath, "wx", 0o600)
    } catch (err: unknown) {
      if ((err as NodeJS.ErrnoException).code === "EEXIST") {
        throw new Error(
          `REFUSED: Checkpoint collision at "${filepath}". Exclusive creation failed (EEXIST). Unsafe concurrent reservation prevented`
        )
      }
      throw err
    }
    try {
      await handle.writeFile(content, "utf8")
      await handle.sync()
    } finally {
      await handle.close()
    }
  }

  async atomicWrite(filepath: string, content: string): Promise<void> {
    const path = await import("node:path")
    const { open, rename, unlink } = await import("node:fs/promises")
    const dir = path.dirname(filepath)
    const tmpFile = path.join(dir, `${path.basename(filepath)}.tmp.${process.pid}.${Date.now()}`)
    const handle = await open(tmpFile, "wx", 0o600)
    try {
      await handle.writeFile(content, "utf8")
      await handle.sync()
    } catch (err) {
      try {
        await unlink(tmpFile)
      } catch {
        // ignore cleanup error
      }
      throw err
    } finally {
      await handle.close()
    }
    await rename(tmpFile, filepath)
  }
}

export class DurableCheckpointManager {
  constructor(private adapter: CheckpointStorageAdapter) {}

  async initializeCheckpoint(
    checkpointFile: string,
    targetDatabase: string
  ): Promise<PartialRecoveryCheckpoint> {
    const state: PartialRecoveryCheckpoint = {
      checkpointVersion: "1.0.0",
      startedAt: new Date().toISOString(),
      targetDatabase,
      status: "in_progress",
      completedSteps: [],
      principals: [],
    }

    try {
      await this.adapter.createExclusive(checkpointFile, JSON.stringify(state, null, 2))
    } catch (err: unknown) {
      if (
        (err instanceof Error && err.message.includes("Checkpoint collision")) ||
        (err as NodeJS.ErrnoException).code === "EEXIST"
      ) {
        let prevStatus = "unknown"
        try {
          const raw = await this.adapter.read(checkpointFile)
          const prev = JSON.parse(raw) as PartialRecoveryCheckpoint
          prevStatus = prev.status || "unknown"
        } catch {
          throw new Error(`REFUSED: Corrupted checkpoint exists at ${checkpointFile}. Manual forensic review required`)
        }
        throw new Error(`REFUSED: Checkpoint already exists with status "${prevStatus}". Unsafe retry prevented`)
      }
      throw err
    }

    return state
  }

  async recordStep(
    checkpointFile: string,
    state: PartialRecoveryCheckpoint,
    step: string,
    principalUpdate?: Partial<CheckpointPrincipal> & { label: "A" | "B" }
  ): Promise<void> {
    state.completedSteps.push(step)
    if (principalUpdate) {
      const existing = state.principals.find((p) => p.label === principalUpdate.label)
      if (existing) {
        Object.assign(existing, principalUpdate)
      } else {
        state.principals.push({ ...principalUpdate })
      }
    }
    await this.adapter.atomicWrite(checkpointFile, JSON.stringify(state, null, 2))
  }

  async recordFailure(
    checkpointFile: string,
    state: PartialRecoveryCheckpoint,
    error: unknown,
    indeterminate: boolean = false
  ): Promise<void> {
    state.status = indeterminate ? "indeterminate" : "failed"
    const rawError = error instanceof Error ? error.message : String(error)
    state.error = redactSensitiveData(rawError)
    try {
      await this.adapter.atomicWrite(checkpointFile, JSON.stringify(state, null, 2))
    } catch {
      // Best-effort
    }
  }

  async markCompleted(
    checkpointFile: string,
    state: PartialRecoveryCheckpoint
  ): Promise<void> {
    state.status = "completed"
    await this.adapter.atomicWrite(checkpointFile, JSON.stringify(state, null, 2))
  }
}

// ---------------------------------------------------------------------------
// Atomic Nonce Store with Claim-If-Absent Semantics (Race-Free)
// ---------------------------------------------------------------------------

export interface AtomicNonceStorageAdapter {
  claimIfAbsent(entry: { nonce: string; runId: string; expiresAt: string }): Promise<boolean>
}

export class DurableAtomicNonceStore implements AtomicNonceStore {
  constructor(private adapter: AtomicNonceStorageAdapter) {}

  async claimOnce(nonce: string, runId: string, expiresAt: string): Promise<boolean> {
    if (!nonce || typeof nonce !== "string" || nonce.trim() === "") {
      throw new Error("REFUSED: Invalid nonce for atomic claim")
    }
    return this.adapter.claimIfAbsent({ nonce, runId, expiresAt })
  }
}

// ---------------------------------------------------------------------------
// Fail-Closed Bootstrap Execution Controller Boundary
// ---------------------------------------------------------------------------

export interface ExecutionControllerContext {
  readonly executionGateOpen: boolean
  readonly pinnedApproval: PinnedOperatorApproval | null
  readonly registryData: unknown
  readonly signedManifest: SignedTaskManifest
  readonly resourceAdapter: RuntimeResourceAdapter
  readonly nonceStore: AtomicNonceStore
  readonly pathSecurityInspection: PathSecurityInspection
  readonly connectionString: string
  readonly nowIso?: string
}

export function verifyBootstrapExecutionPrerequisites(
  ctx: ExecutionControllerContext
): { trustedRegistry: TrustedOperatorRegistry } {
  if (!ctx.executionGateOpen) {
    throw new Error("REFUSED: BOOTSTRAP_EXECUTION_GATE_OPEN is false. Execution is prohibited")
  }

  if (!ctx.pinnedApproval) {
    throw new Error("REFUSED: INDEPENDENT_PINNED_OPERATOR_APPROVAL is null. Execution is prohibited")
  }

  const trustedRegistry = createTrustedOperatorRegistry(
    ctx.registryData,
    ctx.pinnedApproval,
    ctx.nowIso
  )

  verifySignedManifest(ctx.signedManifest, trustedRegistry)

  verifyPathEffectiveSecurity(
    ctx.pathSecurityInspection,
    ctx.pinnedApproval.windowsPrincipal
  )

  return { trustedRegistry }
}

export async function executeBootstrapController(
  ctx: ExecutionControllerContext,
  executeBootstrapEffect: () => Promise<void>
): Promise<void> {
  const { trustedRegistry } = verifyBootstrapExecutionPrerequisites(ctx)

  await verifyRuntimeEnvironmentOwnership(
    ctx.signedManifest.manifest,
    ctx.resourceAdapter,
    ctx.nonceStore,
    ctx.connectionString,
    ctx.nowIso
  )

  await executeBootstrapEffect()
}

