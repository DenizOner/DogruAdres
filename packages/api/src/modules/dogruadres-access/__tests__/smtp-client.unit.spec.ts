import net from "node:net"
import tls from "node:tls"
import { PassThrough } from "node:stream"
import dns from "node:dns"
import { isPrivateIp, resolveAndValidateHost, getResolvedSmtpConfig, SmtpConnection } from "../notifications/smtp/smtp-client"

describe("smtp-client unit tests", () => {
  const originalEnv = process.env

  beforeEach(() => {
    process.env = { ...originalEnv }
  })

  afterAll(() => {
    process.env = originalEnv
  })

  describe("isPrivateIp", () => {
    it("identifies private IPv4 addresses correctly", () => {
      expect(isPrivateIp("10.0.0.1")).toBe(true)
      expect(isPrivateIp("172.16.0.5")).toBe(true)
      expect(isPrivateIp("172.31.255.255")).toBe(true)
      expect(isPrivateIp("192.168.1.1")).toBe(true)
      expect(isPrivateIp("169.254.169.254")).toBe(true)
      expect(isPrivateIp("0.0.0.0")).toBe(true)
    })

    it("allows public hostnames and rejects private addresses by default", () => {
      expect(isPrivateIp("smtp.gmail.com")).toBe(false)
      expect(isPrivateIp("8.8.8.8")).toBe(false)
      expect(isPrivateIp("localhost")).toBe(true)
      expect(isPrivateIp("127.0.0.1")).toBe(true)
      expect(isPrivateIp("localhost", true)).toBe(false)
      expect(isPrivateIp("127.0.0.1", true)).toBe(false)
    })
  })

  describe("getResolvedSmtpConfig", () => {
    it("returns null if no host or from is resolvable", () => {
      delete process.env.SMTP_HOST
      delete process.env.SMTP_FROM_EMAIL
      delete process.env.SMTP_USERNAME
      expect(getResolvedSmtpConfig()).toBeNull()
    })

    it("resolves configuration from SMTP_* environment variables", () => {
      process.env.SMTP_ENABLED = "true"
      process.env.SMTP_HOST = "smtp.gmail.com"
      process.env.SMTP_PORT = "465"
      process.env.SMTP_SECURITY = "ssl"
      process.env.SMTP_USERNAME = "test@gmail.com"
      process.env.SMTP_PASSWORD = "test-app-password"
      process.env.SMTP_FROM_EMAIL = "test@gmail.com"
      process.env.SMTP_FROM_NAME = "DogruAdres Test"

      const config = getResolvedSmtpConfig()
      expect(config).not.toBeNull()
      expect(config?.enabled).toBe(true)
      expect(config?.host).toBe("smtp.gmail.com")
      expect(config?.port).toBe(465)
      expect(config?.security).toBe("ssl")
      expect(config?.username).toBe("test@gmail.com")
      expect(config?.password).toBe("test-app-password")
      expect(config?.fromEmail).toBe("test@gmail.com")
      expect(config?.fromName).toBe("DogruAdres Test")
    })
  })

  describe("transport policy", () => {
    it("rejects plaintext SMTP for external destinations before connecting", async () => {
      const connection = new SmtpConnection({
        enabled: true,
        host: "smtp.example.com",
        port: 25,
        security: "none",
        fromEmail: "sender@example.com",
      })

      await expect(connection.connect()).rejects.toThrow(
        "Unencrypted SMTP is prohibited outside isolated loopback tests"
      )
    })
  })

  describe("SMTP TCP fragment boundaries", () => {
    it("does not accept a partial final reply line or drop its STARTTLS capability", async () => {
      const connection = new SmtpConnection({
        enabled:true,host:"127.0.0.1",port:25,security:"none",
        fromEmail:"sender@example.invalid",socketTimeoutMs:1500,
      })
      const socket=new PassThrough()
      ;(connection as any).socket=socket
      try {
        let resolved=false
        const replyPromise:(Promise<{code:number;message:string}>)=
          (connection as any).readReply()
        void replyPromise.then(()=>{resolved=true})
        socket.write(Buffer.from("250-mail.synthetic\r\n250 "))
        await Promise.resolve()
        expect(resolved).toBe(false)
        socket.write(Buffer.from("STARTTLS\r\n"))
        const reply=await replyPromise
        expect(reply.code).toBe(250)
        expect(reply.message).toBe("250-mail.synthetic\r\n250 STARTTLS\r\n")
      } finally { connection.close() }
    })
  })

  describe("STARTTLS handshake failure", () => {
    it("rejects when the upgraded TLS socket emits an error", async () => {
      const connection = new SmtpConnection({
        enabled: true,
        host: "127.0.0.1",
        port: 587,
        security: "tls",
        fromEmail: "sender@example.invalid",
      })
      const plaintextSocket = new PassThrough()
      const tlsSocket = new PassThrough()
      ;(connection as any).socket = plaintextSocket

      const writeSpy = jest.spyOn(plaintextSocket, "write").mockImplementation((chunk: any) => {
        if (String(chunk) === "STARTTLS\\r\\n") {
          setImmediate(() => plaintextSocket.emit("data", Buffer.from("220 Ready to start TLS\\r\\n")))
        }
        return true
      })
      const tlsConnectSpy = jest.spyOn(tls, "connect").mockReturnValue(tlsSocket as any)

      try {
        const upgrade = connection.upgradeStarttls()
        // Allow the SMTP 220 reply to resolve and the TLS error listener to attach.
        await new Promise<void>((resolve) => setImmediate(resolve))
        expect(tlsConnectSpy).toHaveBeenCalledTimes(1)

        tlsSocket.emit("error", new Error("certificate rejected"))
        await expect(upgrade).rejects.toThrow("STARTTLS handshake failed: certificate rejected")
      } finally {
        connection.close()
        writeSpy.mockRestore()
        tlsConnectSpy.mockRestore()
      }
    })
  })

  describe("SmtpConnection protocol exchange", () => {
    let mockServer: net.Server
    let serverPort: number

    beforeAll(async () => {
      mockServer = net.createServer((socket) => {
        socket.write("220 mock.smtp.server Service ready\r\n")
        let authenticated = false

        socket.on("data", (data) => {
          const str = data.toString("utf-8")
          if (str.startsWith("EHLO")) {
            socket.write("250-mock.smtp.server\r\n250-AUTH LOGIN\r\n250 OK\r\n")
          } else if (str.startsWith("AUTH LOGIN")) {
            socket.write("334 VXNlcm5hbWU6\r\n")
          } else if (str.startsWith(Buffer.from("testuser").toString("base64"))) {
            socket.write("334 UGFzc3dvcmQ6\r\n")
          } else if (str.startsWith(Buffer.from("secretpass").toString("base64"))) {
            authenticated = true
            socket.write("235 2.7.0 Authentication successful\r\n")
          } else if (str.startsWith(Buffer.from("abc def").toString("base64"))) {
            // Accept only the byte-exact password; "abcdef" must not authenticate.
            authenticated = true
            socket.write("235 2.7.0 Authentication successful\r\n")
          } else if (str.startsWith("MAIL FROM:")) {
            socket.write("250 2.1.0 Sender OK\r\n")
          } else if (str.startsWith("RCPT TO:")) {
            socket.write("250 2.1.5 Recipient OK\r\n")
          } else if (str.startsWith("DATA")) {
            socket.write("354 Start mail input; end with <CRLF>.<CRLF>\r\n")
          } else if (str.includes("\r\n.\r\n")) {
            socket.write("250 2.0.0 Message accepted for delivery\r\n")
          } else if (str.startsWith("QUIT")) {
            socket.write("221 2.0.0 Service closing transmission channel\r\n")
            socket.end()
          }
        })
      })

      await new Promise<void>((resolve) => {
        mockServer.listen(0, "127.0.0.1", () => {
          serverPort = (mockServer.address() as net.AddressInfo).port
          resolve()
        })
      })
    })

    afterAll(async () => {
      await new Promise<void>((resolve) => {
        mockServer.close(() => resolve())
      })
    })

    it("successfully connects, authenticates and dispatches email", async () => {
      const connection = new SmtpConnection({
        enabled: true,
        host: "127.0.0.1",
        port: serverPort,
        security: "none",
        username: "testuser",
        password: "secretpass",
        fromEmail: "sender@example.com",
        fromName: "DogruAdres Test",
        connectionTimeoutMs: 3000,
        socketTimeoutMs: 3000,
      })

      await connection.connect()
      const result = await connection.sendMail({
        to: "recipient@example.com",
        subject: "Test Subject",
        text: "Hello World!",
      })

      expect(result.accepted).toEqual(["recipient@example.com"])
      expect(result.messageId).toContain("@127.0.0.1")
    })

    it("preserves internal whitespace in SMTP AUTH LOGIN passwords", async () => {
      const connection = new SmtpConnection({
        enabled: true,
        host: "127.0.0.1",
        port: serverPort,
        security: "none",
        username: "testuser",
        password: "abc def",
        fromEmail: "sender@example.com",
        connectionTimeoutMs: 3000,
        socketTimeoutMs: 3000,
      })

      try {
        await connection.connect()
        const result = await connection.sendMail({
          to: "recipient@example.com",
          subject: "Whitespace Password Regression",
          text: "Loopback test only",
        })
        expect(result.accepted).toEqual(["recipient@example.com"])
      } finally {
        connection.close()
      }
    })
  })
  describe("security validations: CRLF injection, dot-stuffing and SSRF", () => {
    it("rejects CRLF injection in headers", async () => {
      const conn = new SmtpConnection({
        enabled: true,
        host: "127.0.0.1",
        port: 25,
        security: "none",
        fromEmail: "attacker@example.com\r\nBcc: victim@example.com",
      })

      await expect(
        conn.sendMail({
          to: "valid@example.com",
          subject: "Test",
          text: "Body",
        })
      ).rejects.toThrow("CRLF injection detected")

      const conn2 = new SmtpConnection({
        enabled: true,
        host: "127.0.0.1",
        port: 25,
        security: "none",
        fromEmail: "sender@example.com",
      })

      await expect(
        conn2.sendMail({
          to: "valid@example.com\nInjected-Header: evil",
          subject: "Test",
          text: "Body",
        })
      ).rejects.toThrow("CRLF injection detected")
    })

    it("identifies IPv6 and CGNAT private ranges correctly", () => {
      expect(isPrivateIp("100.64.0.1")).toBe(true)
      expect(isPrivateIp("100.127.255.255")).toBe(true)
      expect(isPrivateIp("fe80::1")).toBe(true)
      expect(isPrivateIp("fc00::1")).toBe(true)
      expect(isPrivateIp("::ffff:127.0.0.1")).toBe(true)
    })

    it("correctly identifies and rejects full IPv6 ULA (fc00::/7) addresses including fc42::1", () => {
      expect(isPrivateIp("fc42::1")).toBe(true)
      expect(isPrivateIp("fc00::1")).toBe(true)
      expect(isPrivateIp("fd00::1")).toBe(true)
      expect(isPrivateIp("fd12:3456:789a:1::1")).toBe(true)
      expect(isPrivateIp("fdff:ffff:ffff:ffff:ffff:ffff:ffff:ffff")).toBe(true)
    })

    it("correctly identifies and rejects full IPv6 Link-Local (fe80::/10) addresses including fea0::1", () => {
      expect(isPrivateIp("fea0::1")).toBe(true)
      expect(isPrivateIp("fe80::1")).toBe(true)
      expect(isPrivateIp("fe90::1")).toBe(true)
      expect(isPrivateIp("febf:ffff:ffff:ffff:ffff:ffff:ffff:ffff")).toBe(true)
    })

    it("identifies IPv4-mapped IPv6 private addresses in dotted-decimal and hex notation", () => {
      // Dotted decimal
      expect(isPrivateIp("::ffff:192.168.1.1")).toBe(true)
      expect(isPrivateIp("::ffff:10.0.0.1")).toBe(true)
      expect(isPrivateIp("::ffff:172.16.0.1")).toBe(true)
      expect(isPrivateIp("::ffff:169.254.169.254")).toBe(true)
      expect(isPrivateIp("::ffff:127.0.0.1")).toBe(true)
      expect(isPrivateIp("::ffff:127.0.0.1", true)).toBe(false) // loopback allowed when explicitly requested

      // Hexadecimal representation of mapped IPv4 (e.g. 192.168.1.1 = c0a8:0101 / c0a8:101)
      expect(isPrivateIp("::ffff:c0a8:101")).toBe(true)
      expect(isPrivateIp("::ffff:c0a8:0101")).toBe(true)
      expect(isPrivateIp("::ffff:7f00:1")).toBe(true)
      expect(isPrivateIp("::ffff:7f00:1", true)).toBe(false)
      expect(isPrivateIp("0:0:0:0:0:ffff:c0a8:101")).toBe(true)
    })

    it("allows public IPv4 and IPv6 addresses", () => {
      expect(isPrivateIp("2001:4860:4860::8888")).toBe(false) // Google public DNS IPv6
      expect(isPrivateIp("2606:4700:4700::1111")).toBe(false) // Cloudflare public DNS IPv6
      expect(isPrivateIp("8.8.8.8")).toBe(false)
      expect(isPrivateIp("1.1.1.1")).toBe(false)
      expect(isPrivateIp("::ffff:8.8.8.8")).toBe(false) // Public IPv4 mapped
      expect(isPrivateIp("smtp.gmail.com")).toBe(false) // Hostnames are passed through to DNS resolution
    })

    it("identifies IPv6 unspecified, loopback and documentation addresses", () => {
      expect(isPrivateIp("::")).toBe(true)
      expect(isPrivateIp("::1")).toBe(true)
      expect(isPrivateIp("::1", true)).toBe(false) // loopback allowed in test gate
      expect(isPrivateIp("2001:db8::1")).toBe(true) // Documentation
      expect(isPrivateIp("ff02::1")).toBe(true) // Multicast
    })
  })

  describe("resolveAndValidateHost SSRF protections", () => {
    let originalLookup: typeof dns.promises.lookup

    beforeAll(() => {
      originalLookup = dns.promises.lookup
    })

    afterEach(() => {
      dns.promises.lookup = originalLookup
    })

    it("rejects private/internal literal IPs directly without DNS lookup", async () => {
      await expect(resolveAndValidateHost("fc42::1")).rejects.toThrow(
        "Connecting to private or internal IP range is disallowed: fc42::1"
      )
      await expect(resolveAndValidateHost("fea0::1")).rejects.toThrow(
        "Connecting to private or internal IP range is disallowed: fea0::1"
      )
      await expect(resolveAndValidateHost("::ffff:192.168.1.1")).rejects.toThrow(
        "Connecting to private or internal IP range is disallowed: ::ffff:192.168.1.1"
      )
      await expect(resolveAndValidateHost("::ffff:c0a8:101")).rejects.toThrow(
        "Connecting to private or internal IP range is disallowed: ::ffff:c0a8:101"
      )
      await expect(resolveAndValidateHost("127.0.0.1")).rejects.toThrow(
        "Connecting to private or internal IP range is disallowed: 127.0.0.1"
      )
    })

    it("allows loopback literal when explicitly permitted in test gate", async () => {
      const resolved = await resolveAndValidateHost("127.0.0.1", true)
      expect(resolved).toBe("127.0.0.1")
      const resolvedIpv6 = await resolveAndValidateHost("::1", true)
      expect(resolvedIpv6).toBe("::1")
    })

    it("allows public literal IPs directly", async () => {
      const publicIpv6 = await resolveAndValidateHost("2001:4860:4860::8888")
      expect(publicIpv6).toBe("2001:4860:4860::8888")
      const publicIpv4 = await resolveAndValidateHost("8.8.8.8")
      expect(publicIpv4).toBe("8.8.8.8")
    })

    it("rejects hostnames that resolve to private/link-local IPv6 addresses via DNS (AAAA)", async () => {
      dns.promises.lookup = jest.fn().mockResolvedValue([
        { address: "fc42::1", family: 6 },
      ]) as any

      await expect(resolveAndValidateHost("internal.company.local")).rejects.toThrow(
        "Resolved address fc42::1 for host internal.company.local is in a private/restricted range (SSRF / DNS rebinding protection)"
      )

      dns.promises.lookup = jest.fn().mockResolvedValue([
        { address: "fea0::1", family: 6 },
      ]) as any

      await expect(resolveAndValidateHost("linklocal.company.local")).rejects.toThrow(
        "Resolved address fea0::1 for host linklocal.company.local is in a private/restricted range (SSRF / DNS rebinding protection)"
      )
    })

    it("rejects hostnames that resolve to dual-stack if any resolved address is private", async () => {
      dns.promises.lookup = jest.fn().mockResolvedValue([
        { address: "8.8.8.8", family: 4 },
        { address: "fc42::1", family: 6 },
      ]) as any

      await expect(resolveAndValidateHost("dual-stack-evil.example.com")).rejects.toThrow(
        "Resolved address fc42::1 for host dual-stack-evil.example.com is in a private/restricted range (SSRF / DNS rebinding protection)"
      )
    })

    it("returns pinned IP when hostname resolves to public addresses only", async () => {
      dns.promises.lookup = jest.fn().mockResolvedValue([
        { address: "2001:4860:4860::8888", family: 6 },
      ]) as any

      const result = await resolveAndValidateHost("smtp.google.com")
      expect(result).toBe("2001:4860:4860::8888")
    })
  })
})
