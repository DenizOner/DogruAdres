import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import { createPrivateKey, X509Certificate } from "node:crypto"
import { mkdtempSync, readFileSync, rmSync, existsSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

export interface TaskTlsFixture {
  readonly dir: string
  readonly certPath: string
  readonly keyPath: string
  readonly cert: Buffer
  readonly key: Buffer
  cleanup: () => void
}

/**
 * Generates an isolated, task-owned temporary CA certificate and private key
 * for loopback HTTPS (`127.0.0.1` / `localhost`) with verified SAN, private-key
 * match, and validity window. No hardcoded worktree paths or committed keys.
 */
export function createTaskTlsFixture(options?: {
  baseDir?: string
  prefix?: string
  commonName?: string
}): TaskTlsFixture {
  const dir = mkdtempSync(join(options?.baseDir || tmpdir(), options?.prefix ?? "dogruadres-tls-"))
  const certPath = join(dir, "ca.pem")
  const keyPath = join(dir, "key.pem")
  const cn = options?.commonName ?? "DogruAdres Task Loopback CA"
  const opensslBin =
    (process.env.OPENSSL_BIN && existsSync(process.env.OPENSSL_BIN) ? process.env.OPENSSL_BIN : null) ??
    (process.platform === "win32" && existsSync("C:\\Program Files\\Git\\usr\\bin\\openssl.exe")
      ? "C:\\Program Files\\Git\\usr\\bin\\openssl.exe"
      : "openssl")
  try {
    const res = spawnSync(
      opensslBin,
      [
        "req",
        "-x509",
        "-newkey",
        "rsa:2048",
        "-nodes",
        "-keyout",
        keyPath,
        "-out",
        certPath,
        "-days",
        "1",
        "-subj",
        `/CN=${cn}`,
        "-addext",
        "subjectAltName=DNS:localhost,IP:127.0.0.1",
        "-addext",
        "basicConstraints=critical,CA:TRUE",
      ],
      { encoding: "utf8", timeout: 15000 },
    )
    assert.ok(
      !res.error && res.status === 0,
      `Task TLS certificate generation failed: ${String(res.error ?? res.stderr ?? "exit " + res.status)}`,
    )
    const cert = readFileSync(certPath)
    const key = readFileSync(keyPath)
    const x509 = new X509Certificate(cert)
    assert.ok(x509.checkIP("127.0.0.1"), "Task TLS certificate must include 127.0.0.1 IP SAN")
    assert.ok(x509.checkPrivateKey(createPrivateKey(key)), "Task TLS certificate/private key mismatch")
    assert.ok(Date.parse(x509.validTo) > Date.now(), "Task TLS certificate must not be expired")
    return {
      dir,
      certPath,
      keyPath,
      cert,
      key,
      cleanup: () => {
        rmSync(dir, { recursive: true, force: true })
      },
    }
  } catch (err) {
    rmSync(dir, { recursive: true, force: true })
    throw err
  }
}
