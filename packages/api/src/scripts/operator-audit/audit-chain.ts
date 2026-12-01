import { type TaskResourceManifest } from "./manifest-and-env"
import { createHash, sign, verify } from "node:crypto"
import { canonicalJsonStringify, computeSha256Digest } from "./canonical-json"


// ---------------------------------------------------------------------------
// Audit Trail Protocol (Pre-transaction Intent -> Post-commit / Indeterminate)
// ---------------------------------------------------------------------------

export interface CommittedEntityDigest {
  readonly entityType: "user" | "person" | "actor_mapping" | "login_binding"
  readonly entityId: string
  readonly digestSha256: string
}

export interface ReadbackProvenance {
  readonly verifierIdentity: "independent_database_readback_adapter"
  readonly readbackTimestamp: string
  readonly querySnapshotSha256: string
}

export interface CommittedStateEvidence {
  readonly ceremonyId: string
  readonly targetDatabase: string
  readonly transactionHash: string
  readonly mfaLatchValue: "ARMED"
  readonly provenance: ReadbackProvenance
  readonly committedEntities: CommittedEntityDigest[]
  readonly committedAt: string
  readonly stateDigestSha256: string
}

export interface DatabaseReadbackAdapter {
  queryCommittedState(
    targetDatabase: string,
    transactionHash: string,
    ceremonyId: string
  ): Promise<CommittedStateEvidence>
}

export function computeCommittedStateDigest(
  entities: CommittedEntityDigest[],
  targetDatabase: string,
  mfaLatchValue: "ARMED",
  provenance: ReadbackProvenance
): string {
  const sorted = [...entities].sort((a, b) => {
    const typeCmp = a.entityType.localeCompare(b.entityType)
    return typeCmp !== 0 ? typeCmp : a.entityId.localeCompare(b.entityId)
  })
  const statePayload = {
    targetDatabase,
    mfaLatchValue,
    provenance: {verifierIdentity:provenance.verifierIdentity,querySnapshotSha256:provenance.querySnapshotSha256},
    entities: sorted,
  }
  return computeSha256Digest(canonicalJsonStringify(statePayload))
}

export function createVerifiedCommittedStateEvidence(
  ceremonyId: string,
  targetDatabase: string,
  transactionHash: string,
  mfaLatchValue: "ARMED",
  provenance: ReadbackProvenance,
  committedEntities: CommittedEntityDigest[],
  committedAt: string = new Date().toISOString()
): CommittedStateEvidence {
  if (!transactionHash || typeof transactionHash !== "string" || transactionHash.trim() === "") {
    throw new Error("REFUSED: Invalid or missing transaction hash for committed state evidence")
  }
  if (mfaLatchValue !== "ARMED") {
    throw new Error(`REFUSED: Invalid MFA latch value for committed state evidence: expected "ARMED", got "${mfaLatchValue}"`)
  }
  if (!provenance || provenance.verifierIdentity !== "independent_database_readback_adapter" || !provenance.querySnapshotSha256) {
    throw new Error("REFUSED: Invalid or unverified readback provenance")
  }
  if (!Array.isArray(committedEntities) || committedEntities.length === 0) {
    throw new Error("REFUSED: Committed entities list cannot be empty")
  }
  const stateDigestSha256 = computeCommittedStateDigest(committedEntities, targetDatabase, mfaLatchValue, provenance)
  return {
    ceremonyId,
    targetDatabase,
    transactionHash,
    mfaLatchValue,
    provenance,
    committedEntities,
    committedAt,
    stateDigestSha256,
  }
}

export async function verifyCommittedStateViaAdapter(
  readbackAdapter: DatabaseReadbackAdapter | null,
  targetDatabase: string,
  transactionHash: string,
  ceremonyId: string
): Promise<CommittedStateEvidence> {
  if (!readbackAdapter) {
    throw new Error("BLOCKED: No trusted independent database readback adapter is commissioned")
  }
  const evidence = await readbackAdapter.queryCommittedState(targetDatabase, transactionHash, ceremonyId)
  if (
    !evidence ||
    evidence.ceremonyId !== ceremonyId ||
    evidence.targetDatabase !== targetDatabase ||
    evidence.transactionHash !== transactionHash ||
    evidence.mfaLatchValue !== "ARMED" ||
    evidence.provenance?.verifierIdentity !== "independent_database_readback_adapter"
  ) {
    throw new Error("REFUSED: Database readback evidence failed integrity or provenance verification")
  }
  const expectedDigest = computeCommittedStateDigest(
    evidence.committedEntities,
    evidence.targetDatabase,
    evidence.mfaLatchValue,
    evidence.provenance
  )
  if (evidence.stateDigestSha256 !== expectedDigest) {
    throw new Error("REFUSED: Database readback state digest mismatch")
  }
  return evidence
}

export interface SignedPreIntent {
  readonly recordVersion: "1.0.0"
  readonly ceremonyId: string
  readonly executorType: "automation_agent"
  readonly runId: string
  readonly manifestDigestSha256: string
  readonly operatorId: string
  readonly proposedAction: "ACTIVATE_MFA_DEPLOYMENT_LATCH"
  readonly plannedTimestamp: string
  readonly signatureBase64: string
}

export interface SignedPostCommitOutcome {
  readonly recordVersion: "1.0.0"
  readonly ceremonyId: string
  readonly preIntentDigestSha256: string
  readonly transactionHash: string
  readonly stateDigestSha256: string
  readonly committedEntitiesCount: number
  readonly status: "ARMED"
  readonly verifiedAt: string
  readonly signatureBase64: string
}

export interface IndeterminateFailureRecord {
  readonly recordVersion: "1.0.0"
  readonly ceremonyId: string
  readonly preIntentDigestSha256: string
  readonly status: "INDETERMINATE"
  readonly reason: string
  readonly failedAt: string
  readonly signatureBase64: string
}

export function createSignedPreIntent(
  ceremonyId: string,
  manifest: TaskResourceManifest,
  operatorId: string,
  privateKeyPem: string,
  timestamp: string = new Date().toISOString()
): SignedPreIntent {
  if (manifest.authorizedOperator.executorType !== "automation_agent" ||
      operatorId !== manifest.authorizedOperator.operatorId) {
    throw new Error("REFUSED: Intent signer is not the delegated Local Agent executor")
  }
  const manifestDigest = computeSha256Digest(canonicalJsonStringify(manifest))
  const unsigned = {
    recordVersion: "1.0.0" as const,
    ceremonyId,
    executorType: "automation_agent" as const,
    runId: manifest.runId,
    manifestDigestSha256: manifestDigest,
    operatorId,
    proposedAction: "ACTIVATE_MFA_DEPLOYMENT_LATCH" as const,
    plannedTimestamp: timestamp,
  }
  const payload = Buffer.from(canonicalJsonStringify(unsigned), "utf8")
  const signatureBase64 = sign(null, payload, privateKeyPem).toString("base64")
  return { ...unsigned, signatureBase64 }
}

/**
 * Issues a signed ARMED post-commit outcome.
 *
 * Strict security constraints:
 * - Does NOT accept caller-supplied digests, transaction strings, or synthetic evidence.
 * - Requires a commissioned DatabaseReadbackAdapter to query and verify actual database state.
 * - If no readback adapter is commissioned, explicitly throws BLOCKED.
 */
export async function createSignedPostCommitOutcome(
  ceremonyId: string,
  preIntent: SignedPreIntent,
  readbackAdapter: DatabaseReadbackAdapter | null,
  targetDatabase: string,
  transactionHash: string,
  privateKeyPem: string,
  verifiedAt: string = new Date().toISOString()
): Promise<{ outcome: SignedPostCommitOutcome; evidence: CommittedStateEvidence }> {
  if (!readbackAdapter) {
    throw new Error("BLOCKED: Cannot issue ARMED post-commit outcome without an independently commissioned DatabaseReadbackAdapter")
  }
  if (!transactionHash || typeof transactionHash !== "string" || transactionHash.trim() === "") {
    throw new Error("REFUSED: Invalid or missing transaction hash for post-commit outcome")
  }
  if (preIntent.ceremonyId !== ceremonyId) {
    throw new Error("REFUSED: Pre-intent ceremonyId does not match outcome ceremonyId")
  }

  const evidence = await verifyCommittedStateViaAdapter(
    readbackAdapter,
    targetDatabase,
    transactionHash,
    ceremonyId
  )

  const preIntentDigest = computeSha256Digest(canonicalJsonStringify(preIntent))
  const unsigned = {
    recordVersion: "1.0.0" as const,
    ceremonyId,
    preIntentDigestSha256: preIntentDigest,
    transactionHash: evidence.transactionHash,
    stateDigestSha256: evidence.stateDigestSha256,
    committedEntitiesCount: evidence.committedEntities.length,
    status: "ARMED" as const,
    verifiedAt,
  }
  const payload = Buffer.from(canonicalJsonStringify(unsigned), "utf8")
  const signatureBase64 = sign(null, payload, privateKeyPem).toString("base64")
  return { outcome: { ...unsigned, signatureBase64 }, evidence }
}

export function createIndeterminateFailureRecord(
  ceremonyId: string,
  preIntent: SignedPreIntent,
  privateKeyPem: string,
  reason: string,
  failedAt: string = new Date().toISOString()
): IndeterminateFailureRecord {
  const preIntentDigest = computeSha256Digest(canonicalJsonStringify(preIntent))
  const unsigned = {
    recordVersion: "1.0.0" as const,
    ceremonyId,
    preIntentDigestSha256: preIntentDigest,
    status: "INDETERMINATE" as const,
    reason,
    failedAt,
  }
  const payload = Buffer.from(canonicalJsonStringify(unsigned), "utf8")
  const signatureBase64 = sign(null, payload, privateKeyPem).toString("base64")
  return { ...unsigned, signatureBase64 }
}

/**
 * Verifies an audit ceremony chain (PreIntent -> Outcome).
 *
 * Strict fail-closed constraints:
 * - For ARMED status, caller-supplied digests, hashes, or synthetic evidence objects are NEVER accepted.
 * - An independent DatabaseReadbackAdapter and targetDatabase are MANDATORY.
 * - If readback adapter is null or uncommissioned, returns false (verification fail-closed).
 * - Queries the independent readback adapter and compares returned committed state against outcome.
 */
export async function verifyCeremonyAuditChain(
  preIntent: SignedPreIntent,
  outcome: SignedPostCommitOutcome | IndeterminateFailureRecord,
  publicKeyPem: string,
  readbackAdapter: DatabaseReadbackAdapter | null = null,
  targetDatabase?: string
): Promise<boolean> {
  const { signatureBase64: preSig, ...preBody } = preIntent
  const isPreValid = verify(null, Buffer.from(canonicalJsonStringify(preBody), "utf8"), publicKeyPem, Buffer.from(preSig, "base64"))
  if (!isPreValid) return false

  if (preIntent.ceremonyId !== outcome.ceremonyId) return false

  const preTime = new Date(preIntent.plannedTimestamp).getTime()
  const outTime = new Date("verifiedAt" in outcome ? outcome.verifiedAt : outcome.failedAt).getTime()
  if (isNaN(preTime) || isNaN(outTime) || outTime < preTime) return false

  const expectedDigest = computeSha256Digest(canonicalJsonStringify(preIntent))
  if (outcome.preIntentDigestSha256 !== expectedDigest) return false

  if (outcome.status === "ARMED") {
    if (
      !outcome.stateDigestSha256 ||
      !outcome.transactionHash ||
      typeof outcome.committedEntitiesCount !== "number" ||
      outcome.committedEntitiesCount <= 0
    ) {
      return false
    }
    // Independent readback adapter is mandatory; caller-supplied evidence objects are forbidden
    if (!readbackAdapter || !targetDatabase) {
      return false
    }
    let evidence: CommittedStateEvidence
    try {
      evidence = await verifyCommittedStateViaAdapter(
        readbackAdapter,
        targetDatabase,
        outcome.transactionHash,
        outcome.ceremonyId
      )
    } catch {
      return false
    }

    if (
      evidence.ceremonyId !== outcome.ceremonyId ||
      evidence.targetDatabase !== targetDatabase ||
      evidence.transactionHash !== outcome.transactionHash ||
      evidence.stateDigestSha256 !== outcome.stateDigestSha256 ||
      evidence.committedEntities.length !== outcome.committedEntitiesCount ||
      evidence.mfaLatchValue !== "ARMED"
    ) {
      return false
    }
  }

  const { signatureBase64: outSig, ...outBody } = outcome
  return verify(null, Buffer.from(canonicalJsonStringify(outBody), "utf8"), publicKeyPem, Buffer.from(outSig, "base64"))
}

// ---------------------------------------------------------------------------
// Windows Effective Access Security
// ---------------------------------------------------------------------------

export interface AccessControlEntry {
  readonly principal: string
  readonly rights: string[]
  readonly accessType: "Allow" | "Deny"
  readonly isInherited: boolean
}

export interface PathSecurityInspection {
  readonly path: string
  readonly owner: string
  readonly isReparsePoint: boolean
  readonly entries: AccessControlEntry[]
}

export interface SecurityEnvironmentAdapter {
  inspectPathSecurity(targetPath: string): Promise<PathSecurityInspection>
}

export function verifyPathEffectiveSecurity(
  inspection: PathSecurityInspection,
  authorizedPrincipal: string,
  allowedSystemPrincipals: string[] = ["S-1-5-18", "S-1-5-32-544", "nt authority\\system", "builtin\\administrators"]
): void {
  if (inspection.isReparsePoint) {
    throw new Error(`REFUSED: Path "${inspection.path}" is a reparse point (symlink/junction)`)
  }

  if (inspection.owner.toLowerCase() !== authorizedPrincipal.toLowerCase()) {
    throw new Error(
      `REFUSED: Path "${inspection.path}" owner mismatch: expected "${authorizedPrincipal}", got "${inspection.owner}"`
    )
  }

  const allowedSet = new Set([
    authorizedPrincipal.toLowerCase(),
    ...allowedSystemPrincipals.map((p) => p.toLowerCase()),
  ])

  for (const entry of inspection.entries) {
    if (entry.accessType === "Allow") {
      const p = entry.principal.toLowerCase()
      if (!allowedSet.has(p)) {
        throw new Error(
          `REFUSED: Unexpected readable/authorized principal "${entry.principal}" detected on protected path "${inspection.path}"`
        )
      }
    }
  }
}

// ---------------------------------------------------------------------------
// Task-Private Durable Checkpoints & Sensitive Error Redaction
// ---------------------------------------------------------------------------

const PRIVATE_KEY_BEGIN_MARKER = /-----BEGIN ((?:[A-Z0-9_]+(?: [A-Z0-9_]+)* )?PRIVATE KEY(?: BLOCK)?)-----/i

export function redactSensitiveData(text: string): string {
  if (PRIVATE_KEY_BEGIN_MARKER.test(text)) {
    return "[REDACTED_PRIVATE_KEY]"
  }

  return text
    .replace(/(postgres(?:ql)?:\/\/[^:]+:)[^@]+(@)/gi, "$1[REDACTED_PASSWORD]$2")
    .replace(/(password["':\s]+)[^\s,"'}]+/gi, '$1"[REDACTED]"')
    .replace(/(bearer\s+)[a-zA-Z0-9_\-\.]+/gi, "$1[REDACTED_TOKEN]")
}
