import { createHash, verify } from "node:crypto"
import { canonicalJsonStringify, computePublicKeyFingerprint } from "./canonical-json"


export interface OperatorIdentity {
  readonly executorType: "automation_agent"
  readonly operatorId: string
  readonly windowsSecurityPrincipal: string // SID or Domain\Username
  readonly approvalReference: string // e.g. GitHub Issue approval URL
}

export interface TaskResourceManifest {
  readonly manifestVersion: string
  readonly runId: string
  readonly nonce: string
  readonly taskEnvironmentId: string
  readonly targetDatabase: string
  readonly targetHost: string
  readonly targetPort: string
  readonly targetContainerName: string
  readonly targetVolumeName: string
  readonly authorizedOperator: OperatorIdentity
  readonly targetCommitSha: string
  readonly issuedAt: string
  readonly expiresAt: string
}

export interface SignedTaskManifest {
  readonly manifest: TaskResourceManifest
  readonly signerKeyFingerprint: string
  readonly signatureBase64: string
}

// ---------------------------------------------------------------------------
// Versioned Plain-Data Registry Schema & Factory
// ---------------------------------------------------------------------------

export interface TrustedOperatorEntry {
  readonly executorType: "automation_agent"
  readonly operatorId: string
  readonly windowsPrincipal: string
  readonly approvalReference: string
  readonly publicKeyPem: string
  readonly keyFingerprint: string
  readonly validFrom: string
  readonly validUntil: string
}

export interface TrustedRegistryData {
  readonly registrySchemaVersion: "1.1.0"
  readonly trustDomain: string
  readonly operators: TrustedOperatorEntry[]
}

/**
 * Scope-specific approval supplied by an independently authorized controller.
 * This object must never be derived from the candidate registry, manifest,
 * operator-controlled environment variables or an unverified local file.
 */
export interface PinnedOperatorApproval {
  readonly trustDomain: "dogruadres-m0-mfa"
  readonly executorType: "automation_agent"
  readonly operatorId: string
  readonly runId: string
  readonly windowsPrincipal: string
  readonly approvalReference: string
  readonly keyFingerprint: string
  readonly taskEnvironmentId: string
  readonly targetDatabase: string
  readonly targetCommitSha: string
  readonly validFrom: string
  readonly validUntil: string
}

export interface TrustedOperatorRegistry {
  getApprovedSignerPublicKey(
    signerKeyFingerprint: string,
    manifest: TaskResourceManifest
  ): string | null
  isFingerprintTrusted(fingerprint: string): boolean
  isOperatorApproved(operator: OperatorIdentity): boolean
  getPublicKeyPem(fingerprint: string): string | null
}

/**
 * Validates raw parsed JSON and constructs a callable TrustedOperatorRegistry.
 * Rejects corrupt, missing, substituted, or unapproved registry data.
 */
/**
 * Superseded R0-A signing key: authenticated review found an unexpected
 * effective Windows reader. Keep historical signatures verifiable, but
 * never allow this fingerprint to authorize new runtime mutations.
 * See Issue #239 independent review and 2026-10-23 PO key rotation approval.
 */
const SUPERSEDED_OPERATOR_SIGNER_FINGERPRINTS = new Set([
  "f0e625dc8886b15dbd5a270c9f5d18f57b8ae74f3d75d3f02833123ebb916d52",
])

function refuseSupersededOperatorSigner(fingerprint: string): void {
  if (SUPERSEDED_OPERATOR_SIGNER_FINGERPRINTS.has(fingerprint.toLowerCase())) {
    throw new Error("REFUSED: Operator signing key is superseded and may not authorize new execution")
  }
}

export function createTrustedOperatorRegistry(
  data: unknown,
  independentlyPinned: PinnedOperatorApproval | null,
  nowIso: string = new Date().toISOString()
): TrustedOperatorRegistry {
  if (!independentlyPinned) {
    throw new Error("REFUSED: No independently pinned operator authorization is available")
  }
  refuseSupersededOperatorSigner(independentlyPinned.keyFingerprint)
  if (independentlyPinned.trustDomain !== "dogruadres-m0-mfa" ||
      independentlyPinned.executorType !== "automation_agent" || !independentlyPinned.runId) {
    throw new Error("REFUSED: Pinned approval trust domain is invalid")
  }
  const now = Date.parse(nowIso)
  const validFrom = Date.parse(independentlyPinned.validFrom)
  const validUntil = Date.parse(independentlyPinned.validUntil)
  if (!Number.isFinite(now) || !Number.isFinite(validFrom) || !Number.isFinite(validUntil) ||
      validFrom >= validUntil || now < validFrom || now > validUntil) {
    throw new Error("REFUSED: Independently pinned operator authorization is invalid or expired")
  }
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    throw new Error("REFUSED: Trusted registry data must be a non-null object")
  }
  const reg = data as Record<string, unknown>
  if (reg.registrySchemaVersion !== "1.1.0") {
    throw new Error(`REFUSED: Unsupported registry schema version: ${reg.registrySchemaVersion}`)
  }
  if (reg.trustDomain !== independentlyPinned.trustDomain) {
    throw new Error("REFUSED: Trust domain mismatch with independent approval")
  }
  if (!Array.isArray(reg.operators) || reg.operators.length !== 1) {
    throw new Error("REFUSED: Exactly one independently approved operator entry is required")
  }

  const operatorMap = new Map<string, TrustedOperatorEntry>()
  const fingerprintMap = new Map<string, TrustedOperatorEntry>()

  for (const op of reg.operators) {
    if (
      !op ||
      typeof op !== "object" ||
      op.executorType !== "automation_agent" ||
      !op.operatorId ||
      !op.windowsPrincipal ||
      !op.approvalReference ||
      !op.publicKeyPem ||
      !op.keyFingerprint ||
      typeof op.operatorId !== "string" ||
      typeof op.windowsPrincipal !== "string" ||
      typeof op.approvalReference !== "string" ||
      typeof op.publicKeyPem !== "string" ||
      typeof op.keyFingerprint !== "string" ||
      typeof op.validFrom !== "string" ||
      typeof op.validUntil !== "string"
    ) {
      throw new Error("REFUSED: Malformed operator entry in trusted registry")
    }

    refuseSupersededOperatorSigner(op.keyFingerprint)
    const calculatedFp = computePublicKeyFingerprint(op.publicKeyPem)
    if (calculatedFp.toLowerCase() !== op.keyFingerprint.toLowerCase()) {
      throw new Error(`REFUSED: Key fingerprint mismatch for operator "${op.operatorId}"`)
    }

    const entryFrom = Date.parse(op.validFrom)
    const entryUntil = Date.parse(op.validUntil)
    if (!Number.isFinite(entryFrom) || !Number.isFinite(entryUntil) || entryFrom >= entryUntil ||
        now < entryFrom || now > entryUntil) {
      throw new Error("REFUSED: Operator entry has invalid or expired validity interval")
    }
    if (
      op.executorType !== independentlyPinned.executorType ||
      op.operatorId !== independentlyPinned.operatorId ||
      op.windowsPrincipal.toLowerCase() !== independentlyPinned.windowsPrincipal.toLowerCase() ||
      op.approvalReference !== independentlyPinned.approvalReference ||
      op.keyFingerprint.toLowerCase() !== independentlyPinned.keyFingerprint.toLowerCase() ||
      op.validFrom !== independentlyPinned.validFrom ||
      op.validUntil !== independentlyPinned.validUntil
    ) {
      throw new Error("REFUSED: Operator registry is not bound to the independent approval")
    }
    operatorMap.set(op.operatorId, op)
    fingerprintMap.set(op.keyFingerprint.toLowerCase(), op)
  }

  return {
    getApprovedSignerPublicKey(signerKeyFingerprint: string, manifest: TaskResourceManifest): string | null {
      const approvedOperator = manifest.authorizedOperator
      if (
        signerKeyFingerprint.toLowerCase() !== independentlyPinned.keyFingerprint.toLowerCase() ||
        approvedOperator.executorType !== independentlyPinned.executorType ||
        approvedOperator.operatorId !== independentlyPinned.operatorId ||
        manifest.runId !== independentlyPinned.runId ||
        approvedOperator.windowsSecurityPrincipal.toLowerCase() !== independentlyPinned.windowsPrincipal.toLowerCase() ||
        approvedOperator.approvalReference !== independentlyPinned.approvalReference ||
        manifest.taskEnvironmentId !== independentlyPinned.taskEnvironmentId ||
        manifest.targetDatabase !== independentlyPinned.targetDatabase ||
        manifest.targetCommitSha.toLowerCase() !== independentlyPinned.targetCommitSha.toLowerCase()
      ) {
        return null
      }
      return fingerprintMap.get(signerKeyFingerprint.toLowerCase())?.publicKeyPem ?? null
    },
    isFingerprintTrusted(fingerprint: string): boolean {
      return fingerprintMap.has(fingerprint.toLowerCase())
    },
    isOperatorApproved(operator: OperatorIdentity): boolean {
      if (operator.executorType !== "automation_agent") return false
      const entry = operatorMap.get(operator.operatorId)
      if (!entry) return false
      return (
        entry.executorType === operator.executorType &&
        entry.windowsPrincipal.toLowerCase() === operator.windowsSecurityPrincipal.toLowerCase() &&
        entry.approvalReference === operator.approvalReference
      )
    },
    getPublicKeyPem(fingerprint: string): string | null {
      const entry = fingerprintMap.get(fingerprint.toLowerCase())
      return entry ? entry.publicKeyPem : null
    },
  }
}

export interface RuntimeResourceAdapter {
  inspectContainer(containerName: string): Promise<{ exists: boolean; isRunning: boolean; volumeNames: string[] }>
  inspectDatabase(connectionString: string): Promise<{ dbName: string; isExclusive: boolean }>
  getCurrentGitSha(): Promise<string>
  getOperatorPrincipal(): Promise<{ windowsPrincipal: string }>
}

/**
 * Atomic anti-replay contract.
 */
export interface AtomicNonceStore {
  claimOnce(nonce: string, runId: string, expiresAt: string): Promise<boolean>
}

/**
 * Verifies Ed25519 signature and pinned operator public-key fingerprint and authorization scope.
 */
export function verifySignedManifest(
  signedManifest: SignedTaskManifest,
  trustedRegistry: TrustedOperatorRegistry
): void {
  const { manifest, signerKeyFingerprint, signatureBase64 } = signedManifest
  refuseSupersededOperatorSigner(signerKeyFingerprint)
  if (manifest?.authorizedOperator?.executorType !== "automation_agent" ||
      manifest?.manifestVersion !== "1.1.0") {
    throw new Error("REFUSED: Expected explicit non-human executor and current manifest version")
  }

  // Signature key and asserted operator must belong to ONE independently
  // approved entry, including the exact authorized task and commit scope.
  const publicKeyPem = trustedRegistry.getApprovedSignerPublicKey(signerKeyFingerprint, manifest)
  if (!publicKeyPem) {
    throw new Error("REFUSED: Signer key and operator do not match independently pinned authorization scope")
  }

  const calculatedFingerprint = computePublicKeyFingerprint(publicKeyPem)
  if (calculatedFingerprint.toLowerCase() !== signerKeyFingerprint.toLowerCase()) {
    throw new Error("REFUSED: Public key does not match claimed fingerprint")
  }

  let canonicalPayload: Buffer
  try {
    canonicalPayload = Buffer.from(canonicalJsonStringify(manifest), "utf8")
  } catch (err: unknown) {
    throw new Error(`REFUSED: Manifest failed canonical serialization: ${String(err)}`)
  }

  const signatureBuffer = Buffer.from(signatureBase64, "base64")
  const isValid = verify(null, canonicalPayload, publicKeyPem, signatureBuffer)
  if (!isValid) {
    throw new Error("REFUSED: Ed25519 signature verification failed for task manifest")
  }
}

/**
 * Verifies runtime target alignment and enforces atomic anti-replay.
 */
export async function verifyRuntimeEnvironmentOwnership(
  manifest: TaskResourceManifest,
  adapter: RuntimeResourceAdapter,
  nonceStore: AtomicNonceStore,
  connectionString: string,
  nowIso: string = new Date().toISOString()
): Promise<void> {
  const now = new Date(nowIso).getTime()
  const issued = new Date(manifest.issuedAt).getTime()
  const expires = new Date(manifest.expiresAt).getTime()

  if (!Number.isFinite(now) || isNaN(issued) || isNaN(expires) || now < issued || now > expires) {
    throw new Error(`REFUSED: Manifest is expired or not yet valid (now: ${nowIso}, valid: ${manifest.issuedAt} to ${manifest.expiresAt})`)
  }

  const actualSha = await adapter.getCurrentGitSha()
  if (actualSha.toLowerCase() !== manifest.targetCommitSha.toLowerCase()) {
    throw new Error(`REFUSED: Git commit mismatch (actual: ${actualSha}, manifest: ${manifest.targetCommitSha})`)
  }

  const principal = await adapter.getOperatorPrincipal()
  if (
    principal.windowsPrincipal.toLowerCase() !==
    manifest.authorizedOperator.windowsSecurityPrincipal.toLowerCase()
  ) {
    throw new Error(
      `REFUSED: Operator principal mismatch (actual: ${principal.windowsPrincipal}, manifest: ${manifest.authorizedOperator.windowsSecurityPrincipal})`
    )
  }

  const containerInfo = await adapter.inspectContainer(manifest.targetContainerName)
  if (!containerInfo.exists || !containerInfo.isRunning) {
    throw new Error(`REFUSED: Target container "${manifest.targetContainerName}" does not exist or is not running`)
  }

  if (!containerInfo.volumeNames.includes(manifest.targetVolumeName)) {
    throw new Error(
      `REFUSED: Container "${manifest.targetContainerName}" does not mount authorized volume "${manifest.targetVolumeName}"`
    )
  }

  const dbInfo = await adapter.inspectDatabase(connectionString)
  if (dbInfo.dbName.toLowerCase() !== manifest.targetDatabase.toLowerCase()) {
    throw new Error(`REFUSED: Database identity mismatch (actual: ${dbInfo.dbName}, manifest: ${manifest.targetDatabase})`)
  }
  if (!dbInfo.isExclusive) {
    throw new Error(`REFUSED: Target database "${dbInfo.dbName}" has active concurrent client sessions`)
  }

  // Claim the nonce only after all read-only resource and identity checks.
  // The claim itself is a persistent side effect and must not be spent on
  // a wrong commit, principal, container, volume or database.
  const claimed = await nonceStore.claimOnce(manifest.nonce, manifest.runId, manifest.expiresAt)
  if (!claimed) {
  throw new Error(`REFUSED: Nonce "${manifest.nonce}" has already been consumed or claim conflicted (anti-replay violation)`)
  }
}
