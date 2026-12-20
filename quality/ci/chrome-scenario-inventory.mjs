import { createHash } from "node:crypto"

const DIRECT_WRITE_MARKER = /(?:process\.stdout\.write|console\.log)\(\s*("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*')\s*\)/gs
const CHROME_MARKER = /^(?:PASS|OBSERVED|NOT TESTED|FAIL) B22(?:\b|:)|^PASS Medusa 2\.21\.2 CLI db:migrate:|^PASS B06 disposable native activation\b/

export function gitBlobSha(contents) {
  const bytes = Buffer.isBuffer(contents) ? contents : Buffer.from(contents, "utf8")
  return createHash("sha1")
    .update(Buffer.from("blob " + String(bytes.length) + "\0", "utf8"))
    .update(bytes)
    .digest("hex")
}

export function collectChromeSourceMarkers(contents) {
  const markers = []
  for (const call of String(contents).matchAll(DIRECT_WRITE_MARKER)) {
    let value
    try {
      const literal = call[1]
      if (literal.startsWith('"')) {
        value = JSON.parse(literal)
      } else {
        // Single-quoted static JS strings are accepted; interpolation and
        // template literals are deliberately not evaluated.
        value = literal.slice(1, -1)
          .replace(/\\n/g, "\n")
          .replace(/\\r/g, "\r")
          .replace(/\\t/g, "\t")
          .replace(/\\'/g, "'")
          .replace(/\\\\/g, "\\")
      }
    } catch {
      throw new Error("Invalid stdout marker string literal in Chrome scenario inventory")
    }
    for (const line of value.split(/\r?\n/)) {
      const marker = line.trimStart().trimEnd()
      if (CHROME_MARKER.test(marker)) markers.push(marker)
    }
  }
  return markers
}

export function stableChromeScenarioId(sourcePath, marker) {
  // FNV-1a 64-bit over UTF-8 source path + marker: stable when line numbers move.
  let hash = 14695981039346656037n
  for (const byte of Buffer.from(sourcePath + "\0" + marker, "utf8")) {
    hash ^= BigInt(byte)
    hash = BigInt.asUintN(64, hash * 1099511628211n)
  }
  return "B22-" + hash.toString(16).padStart(16, "0")
}
