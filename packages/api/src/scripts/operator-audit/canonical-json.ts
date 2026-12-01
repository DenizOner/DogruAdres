import { createHash, verify, sign } from "node:crypto"

/**
 * Strict canonical JSON serialization according to RFC 8785 (JSON Canonicalization Scheme - JCS)
 * and RFC 7493 (I-JSON).
 *
 * Rejection contract (Fail-Closed):
 * - Reject NaN, Infinity, -Infinity.
 * - Reject sparse arrays, circular references, lone surrogate code points (malformed UTF-16).
 * - Reject unsupported types (undefined, symbols, functions, BigInt) anywhere in the input structure.
 * - Normalize -0 to 0.
 * - Sort object keys lexicographically by UTF-16 code units.
 */
export function canonicalJsonStringify(val: unknown, seen: Set<object> = new Set()): string {
  if (val === null) return "null"
  if (typeof val === "boolean") return val ? "true" : "false"
  if (typeof val === "number") {
    if (!Number.isFinite(val)) {
      throw new Error("RFC 8785: NaN and Infinity are forbidden in canonical JSON")
    }
    if (Object.is(val, -0)) return "0"
    return String(val)
  }
  if (typeof val === "string") {
    if (/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/.test(val)) {
      throw new Error("RFC 8785: Lone surrogate code point detected in string (invalid Unicode)")
    }
    return JSON.stringify(val)
  }
  if (typeof val === "bigint" || typeof val === "symbol" || typeof val === "function" || val === undefined) {
    throw new Error(`RFC 8785: Unsupported value type for canonical serialization: ${typeof val}`)
  }
  if (Array.isArray(val)) {
    if (seen.has(val)) {
      throw new Error("RFC 8785: Circular reference detected in array")
    }
    seen.add(val)
    // Sparse array check
    for (let i = 0; i < val.length; i++) {
      if (!(i in val) || val[i] === undefined) {
        throw new Error("RFC 8785: Sparse arrays or undefined elements are forbidden in canonical JSON")
      }
    }
    const elements = val.map((item) => canonicalJsonStringify(item, seen))
    seen.delete(val)
    return "[" + elements.join(",") + "]"
  }
  if (typeof val === "object") {
    if (seen.has(val)) {
      throw new Error("RFC 8785: Circular reference detected in object")
    }
    seen.add(val)
    if (val instanceof Date) {
      seen.delete(val)
      return JSON.stringify(val.toISOString())
    }
    // Reject non-plain objects (e.g. RegExp, Map, Set, custom classes without plain dictionary structure)
    const proto = Object.getPrototypeOf(val)
    if (proto !== null && proto !== Object.prototype) {
      throw new Error("RFC 8785: Unsupported complex object type for canonical serialization")
    }

    const record = val as Record<string, unknown>
    const keys = Object.keys(record).sort((a, b) => {
      const len = Math.min(a.length, b.length)
      for (let i = 0; i < len; i++) {
        const codeA = a.charCodeAt(i)
        const codeB = b.charCodeAt(i)
        if (codeA !== codeB) return codeA - codeB
      }
      return a.length - b.length
    })

    const entries: string[] = []
    for (const key of keys) {
      const v = record[key]
      if (v === undefined || typeof v === "symbol" || typeof v === "function") {
        throw new Error(`RFC 8785: Undefined, symbol or function value found at key "${key}"`)
      }
      entries.push(canonicalJsonStringify(key, seen) + ":" + canonicalJsonStringify(v, seen))
    }
    seen.delete(val)
    return "{" + entries.join(",") + "}"
  }
  throw new Error(`RFC 8785: Unsupported type for canonical serialization: ${typeof val}`)
}

export function computeSha256Digest(data: string | Buffer): string {
  return createHash("sha256").update(data).digest("hex")
}

export function computePublicKeyFingerprint(publicKeyPem: string): string {
  const cleanPem = publicKeyPem.trim().replace(/\r\n/g, "\n")
  return computeSha256Digest(cleanPem)
}
