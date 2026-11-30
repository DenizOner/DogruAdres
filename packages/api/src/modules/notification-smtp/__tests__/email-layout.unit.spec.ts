import { escapeHtml, buildEmailHtml, primaryButton, securityNote, linkBox, statusBadge } from "../email-layout"

describe("email-layout helpers", () => {
  describe("escapeHtml", () => {
    it("escapes all five HTML special chars", () => {
      expect(escapeHtml("&<>\"'")).toBe("&amp;&lt;&gt;&quot;&#039;")
    })
    it("returns unchanged strings without special chars", () => {
      expect(escapeHtml("DoğruAdres Platformu 2024")).toBe("DoğruAdres Platformu 2024")
    })
    it("escapes angle brackets in a URL", () => {
      expect(escapeHtml("<script>")).toContain("&lt;script&gt;")
    })
  })

  describe("buildEmailHtml", () => {
    it("produces a complete HTML document with lang=tr", () => {
      const html = buildEmailHtml({ subtitle: "Test Alt Başlık", body: "<p>İçerik</p>" })
      expect(html).toContain('lang="tr"')
      expect(html).toContain("DoğruAdres")
      expect(html).toContain("Test Alt Başlık")
      expect(html).toContain("<p>İçerik</p>")
      expect(html).toContain("destek@dogruadres.net")
      expect(html).toContain("#0e66c2")
    })
    it("escapes subtitle special chars", () => {
      const html = buildEmailHtml({ subtitle: "A <B> & C", body: "" })
      expect(html).toContain("A &lt;B&gt; &amp; C")
    })
  })

  describe("primaryButton", () => {
    it("renders an anchor with the branded blue color", () => {
      const btn = primaryButton("https://example.com/action", "Butonu Tıkla")
      expect(btn).toContain("#0e66c2")
      expect(btn).toContain("href=\"https://example.com/action\"")
      expect(btn).toContain("Butonu Tıkla")
    })
    it("escapes href special chars", () => {
      const btn = primaryButton('https://example.com?a=1&b=2', "Tıkla")
      expect(btn).toContain("&amp;")
    })
  })

  describe("securityNote", () => {
    it("renders a note box with the left-border brand color", () => {
      const note = securityNote("Bu bağlantı 15 dakika geçerlidir.")
      expect(note).toContain("Güvenlik Notu:")
      expect(note).toContain("#0e66c2")
      expect(note).toContain("Bu bağlantı 15 dakika geçerlidir.")
    })
  })

  describe("linkBox", () => {
    it("renders both a visible and href link", () => {
      const box = linkBox("https://example.com/reset?token=abc")
      expect(box).toContain("href=\"https://example.com/reset?token=abc\"")
      expect(box).toContain("Buton çalışmıyorsa")
    })
  })

  describe("statusBadge", () => {
    it("renders green approved badge", () => {
      const badge = statusBadge(true)
      expect(badge).toContain("#dcfce7")
      expect(badge).toContain("Onaylandı")
    })
    it("renders red rejected badge", () => {
      const badge = statusBadge(false)
      expect(badge).toContain("#fee2e2")
      expect(badge).toContain("Reddedildi")
    })
  })
})
