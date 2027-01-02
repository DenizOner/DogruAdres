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
