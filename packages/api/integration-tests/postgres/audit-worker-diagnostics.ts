/**
 * Redacts secrets and personal identifiers from disposable B22 worker logs.
 * This is deliberately test-harness scoped; application audit payloads are
 * independently redacted by their own domain contracts.
 */
export function redactAuditWorkerDiagnostic(value: unknown): string {
  return String(value)
    // Connection strings can contain user/password credentials before key/value fields.
    .replace(/postgres(?:ql)?:\/\/[^\s"'<>]+/gi, "postgres://[redacted]")
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, "[email]")
    // Authorization tokens and common opaque credential formats.
    .replace(/\bBearer\s+[A-Za-z0-9._~+/=-]+/gi, "Bearer [redacted]")
    .replace(/\b(?:gh[pousr]_[A-Za-z0-9_]{20,}|github_pat_[A-Za-z0-9_]{20,})\b/gi, "[redacted]")
    .replace(/\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g, "[redacted]")
    // JSON and plain-text key/value forms, including quoted JSON property names.
    .replace(
      /((?:"?(?:password|passwd|secret|token|authorization|cookie|api[_-]?key|client[_-]?secret|access[_-]?token|refresh[_-]?token|dsn|database[_-]?url|connection[_-]?string|da[_-]?session|session(?:[_-]?(?:id|token|cookie))?|sid|jsessionid|phpsessid)"?)\s*[:=]\s*)("[^"]*"|'[^']*'|[^\s,;]+)/gi,
      "$1[redacted]"
    )
    // URL query credentials and session-cookie fields.
    .replace(/([?&](?:access_token|refresh_token|token|code|secret|api[_-]?key|signature|sig)=)[^&#\s]+/gi, "$1[redacted]")
    .replace(
      /((?:da[_-]?session|session(?:[_-]?(?:id|token|cookie))?|sid|jsessionid|phpsessid)\s*[=:]\s*)("[^"]*"|'[^']*'|[^\s,;]+)/gi,
      "$1[redacted]"
    )
    // Cookie headers can carry multiple opaque values and attributes; suppress the whole header.
    .replace(/((?:set-cookie|cookie)\s*:\s*)[^\r\n]+/gi, "$1[redacted]");
}

 
const auditWorkerDiagnosticPattern =
  /(error|fatal|warn|failed|unable|could not|cannot|ECONN|EADDR|MODULE_NOT_FOUND|scheduler|cron|B22 crash child)/i;

/**
 * Apply the B22 parent's real line-selection, JSON extraction and redaction
 * contract before a diagnostic is appended to its externally visible summary.
 * Exported so tests exercise the actual capture boundary, not only the lower-level
 * redaction primitive.
 */
export function sanitizeAuditWorkerParentDiagnostic(
  stream: "stdout" | "stderr",
  raw: string,
  knownSecrets: readonly string[] = []
): string | null {
  const line = String(raw).replace(/\\r$/, "").trim();
  if (!line || !auditWorkerDiagnosticPattern.test(line)) return null;

  let message = line;
  try {
    const parsed = JSON.parse(line);
    const level = String(parsed.level ?? parsed.severity ?? "");
    const body = String(parsed.message ?? parsed.error ?? "");
    if (!auditWorkerDiagnosticPattern.test(level + " " + body)) return null;
    message = (level ? level + ": " : "") + body;
  } catch {
    // Native Medusa diagnostics are not always JSON; sanitize the filtered line.
  }

  for (const secret of knownSecrets) {
    if (typeof secret === "string" && secret.length > 0) {
      message = message.split(secret).join("[redacted]");
    }
  }
  return stream + ": " + redactAuditWorkerDiagnostic(message).slice(0, 360);
}
