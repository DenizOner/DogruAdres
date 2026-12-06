/**
 * #632: Real-browser Chrome/Edge CDP + axe-core (4.14.0) WCAG 2.2 A/AA acceptance test
 * for the /organization corporate vehicle workspace (#company-vehicles-panel).
 * Zero external Playwright dependency — uses native headless browser + CDP WebSocket.
 */
import assert from "node:assert/strict"
import { spawn } from "node:child_process"
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs"
import { createServer, get as httpGet } from "node:http"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { consoleStyles } from "../../src/workspaces/shared/shell/styles"
import { organizationConsoleHtml } from "../../src/workspaces/shared/composition/html"
import { organizationConsoleScripts } from "../../src/workspaces/shared/composition/scripts"

function findBrowser(): string {
  const candidates = [
    process.env.CHROME_PATH,
    "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
    "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
    "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe",
    "/usr/bin/google-chrome",
    "/usr/bin/chromium",
    "/usr/bin/chromium-browser",
  ].filter(Boolean) as string[]
  for (const p of candidates) {
    if (existsSync(p)) return p
  }
  throw new Error("No local Chrome or Edge binary found for real-browser verification")
}

async function run() {
  const vehiclesByOrg: Record<string, any[]> = {
    daorg_alpha: [
      {
        id: "daveh_seed_1",
        organization_id: "daorg_alpha",
        plate: "34 abc 123",
        plate_key: "34ABC123",
        vin: "WVWZZZ1JZXW000001",
        vin_key: "WVWZZZ1JZXW000001",
        make: "VW",
        model: "Caddy",
        model_year: 2022,
        label: "Filo 1",
        created_at: "2026-01-01T00:00:00.000Z",
        updated_at: "2026-01-01T00:00:00.000Z",
      },
    ],
    daorg_beta: [],
  }

  const pageHtml = `<!doctype html><html lang="tr"><head><meta charset="utf-8"><title>DoğruAdres Araç Kabul</title><style>${consoleStyles}</style></head><body>${organizationConsoleHtml}<script>${organizationConsoleScripts}</script></body></html>`

  // Count actual fixture requests at arrival, not just successful responses.
  let vehiclePostRequests = 0
  let expectedCreateRequests = 0
  const server = createServer((req, res) => {
    const u = new URL(req.url || "/", "http://127.0.0.1")
    if (u.pathname === "/organization") {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" })
      res.end(pageHtml)
      return
    }
    res.setHeader("Content-Type", "application/json")
    if (u.pathname === "/personal/session") {
      res.end(JSON.stringify({ person: { id: "daprs_1", email: "test@example.com" }, csrf_token: "csrf_test_1" }))
      return
    }
    if (u.pathname === "/personal/links") {
      res.end(JSON.stringify({ bindings: [] }))
      return
    }
    if (u.pathname === "/personal/organizations") {
      const id = u.searchParams.get("id")
      if (id === "daorg_alpha") {
        res.end(JSON.stringify({ organizations: [{ id: "daorg_alpha", name: "Alpha Filo A.Ş.", role: "owner", status: "active" }] }))
        return
      }
      if (id === "daorg_beta") {
        res.end(JSON.stringify({ organizations: [{ id: "daorg_beta", name: "Beta Lojistik", role: "member", status: "active" }] }))
        return
      }
      res.end(
        JSON.stringify({
          organizations: [
            { id: "daorg_alpha", name: "Alpha Filo A.Ş.", role: "owner", status: "active" },
            { id: "daorg_beta", name: "Beta Lojistik", role: "member", status: "active" },
          ],
        })
      )
      return
    }
    if (u.pathname === "/organization/vehicles/contacts" && req.method === "GET") {
      const orgId = u.searchParams.get("organization") || ""
      res.end(JSON.stringify({
        organization_id: orgId,
        contacts: orgId === "daorg_alpha"
          ? [{ link_id: "davcl_1", contact_id: "dacnt_1", role_label: "driver", contact: { id: "dacnt_1", display_name: "Ali Kaya", status: "active" }, unlinked_at: null }]
          : [],
      }))
      return
    }
    if (u.pathname === "/organization/contacts" && req.method === "GET") {
      const orgId = u.searchParams.get("organization") || ""
      if (orgId === "daorg_beta") {
        res.writeHead(403)
        res.end(JSON.stringify({ message: "Access denied" }))
        return
      }
      res.end(JSON.stringify({
        contacts: [{ id: "dacnt_1", display_name: "Ali Kaya", contact_type: "person", status: "active" }],
      }))
      return
    }
    if (u.pathname === "/organization/vehicles/orders" && req.method === "GET") {
      const orgId = u.searchParams.get("organization") || ""
      res.end(JSON.stringify({
        organization_id: orgId,
        fitment_claimed: false,
        assignments: orgId === "daorg_alpha"
          ? [{ id: "davoa_1", order_id: "order_1", order_item_id: "ordli_1", item_title_snapshot: "Ön Fren Balatası", quantity: 2, unit_price_snapshot_try: "950.00", order_status_snapshot: "canceled", unassigned_at: null }]
          : [],
        available_items: orgId === "daorg_alpha"
          ? [{ order_group_id: "og_1", order_id: "order_1", order_item_id: "ordli_1", order_display_id: 101, item_title: "Ön Fren Balatası", total_quantity: 5, assigned_quantity: 2, remaining_quantity: 3 }]
          : [],
      }))
      return
    }
    if (u.pathname === "/organization/quotes") {
      const orgId = u.searchParams.get("organization") || ""
      if (!(globalThis as any).__mockQuotes) (globalThis as any).__mockQuotes = []
      const qList: any[] = (globalThis as any).__mockQuotes
      if (req.method === "GET") {
        const vid = u.searchParams.get("vehicle_id")
        const items = qList.filter((q) => q.organization_id === orgId && (!vid || q.vehicle_id === vid))
        res.end(JSON.stringify({
          organization_id: orgId,
          role: "owner",
          settings: { default_validity_business_days: 7, default_draft_watermark: true, watermark_text: "TASLAK" },
          quotes: items,
          total: items.length,
          limit: 100,
          offset: 0,
          has_more: false,
        }))
        return
      }
      let body = ""
      req.on("data", (c) => (body += c))
      req.on("end", () => {
        const parsed = body ? JSON.parse(body) : {}
        if (req.method === "POST") {
          const item = {
            id: `daqt_${qList.length + 1}`,
            organization_id: orgId,
            vehicle_id: parsed.vehicle_id ?? null,
            quote_number: `TKL-2026-000${qList.length + 1}`,
            title: parsed.title || "Teklif",
            status: "draft",
            total_kurus: 120000,
            draft_watermark_enabled: true,
            watermark_text: "TASLAK",
            recipient_name: parsed.recipient_name ?? "Ali Kaya",
            recipient_contact_id: parsed.recipient_contact_id ?? null,
            active_version: 1,
            created_by_person_id: "daper_1",
            approved_by_person_id: null,
          }
          qList.push(item)
          res.writeHead(201)
          res.end(JSON.stringify({ quote: item }))
          return
        }
        if (req.method === "PATCH") {
          const qid = u.searchParams.get("quote_id")
          const target = qList.find((q) => q.id === qid && q.organization_id === orgId)
          if (!target) { res.writeHead(404); res.end(JSON.stringify({ message: "Not found" })); return }
          if (parsed.action === "approve") {
            target.status = "approved"
            target.approved_by_person_id = "daper_1"
          } else if (parsed.action === "record_send") {
            target.status = "sent"
            target.sent_at = new Date().toISOString()
            target.recipient_channel = parsed.recipient_channel || "manual"
          } else {
            target.title = parsed.title || target.title
            target.active_version += 1
            target.status = "draft"
            target.approved_by_person_id = null
          }
          res.end(JSON.stringify({ quote: target }))
          return
        }
        res.writeHead(400)
        res.end(JSON.stringify({ message: "Unsupported" }))
      })
      return
    }
    if (u.pathname === "/organization/vehicles") {
      const orgId = u.searchParams.get("organization") || ""
      const list = vehiclesByOrg[orgId] || []
      if (req.method === "GET") {
        const incDel = u.searchParams.get("include_deleted") === "1"
        const out = incDel && orgId === "daorg_alpha"
          ? [...list, { id: "daveh_arch_1", organization_id: orgId, plate: "35 ARCH 99", plate_key: "35ARCH99", make: "Ford", model: "Transit", deleted_at: "2026-12-04T10:00:00.000Z" }]
          : list
        res.end(JSON.stringify({ vehicles: out }))
        return
      }
      if (req.method === "POST") vehiclePostRequests++
      let body = ""
      req.on("data", (c) => (body += c))
      req.on("end", () => {
        const parsed = body ? JSON.parse(body) : {}
        if (req.method === "POST") {
          if (orgId === "daorg_alpha" && parsed.plate === "06 def 456") expectedCreateRequests++
          const item = {
            id: `daveh_${Date.now()}`,
            organization_id: orgId,
            plate: parsed.plate ?? null,
            plate_key: parsed.plate ? String(parsed.plate).replace(/[ \u00a0-]/g, "").toUpperCase() : null,
            vin: parsed.vin ?? null,
            vin_key: parsed.vin ? String(parsed.vin).trim().toUpperCase() : null,
            make: parsed.make ?? null,
            model: parsed.model ?? null,
            model_year: parsed.model_year ?? null,
            label: parsed.label ?? null,
            created_at: new Date().toISOString(),
            updated_at: new Date().toISOString(),
          }
          list.push(item)
          res.writeHead(201)
          res.end(JSON.stringify({ vehicle: item }))
          return
        }
        if (req.method === "DELETE") {
          const vid = u.searchParams.get("vehicle_id")
          vehiclesByOrg[orgId] = list.filter((v) => v.id !== vid)
          res.writeHead(204)
          res.end()
          return
        }
        res.writeHead(400)
        res.end(JSON.stringify({ message: "Unsupported" }))
      })
      return
    }
    res.end(JSON.stringify({}))
  })

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
  const port = (server.address() as any).port
  const baseUrl = `http://127.0.0.1:${port}/organization`
  const userDataDir = mkdtempSync(join(tmpdir(), "da-veh-cdp-"))
  const browserPath = findBrowser()

  const proc = spawn(
    browserPath,
    [
      "--headless=new",
      "--disable-gpu",
      "--no-sandbox",
      "--remote-debugging-port=0",
      `--user-data-dir=${userDataDir}`,
      baseUrl,
    ],
    { stdio: ["ignore", "pipe", "pipe"] }
  )

  try {
    const wsUrl = await new Promise<string>((resolve, reject) => {
      let errBuf = ""
      const timer = setTimeout(() => reject(new Error(`CDP timeout: ${errBuf}`)), 15000)
      proc.stderr.on("data", (chunk) => {
        errBuf += String(chunk)
        const m = errBuf.match(/DevTools listening on (ws:\/\/[^\s]+)/)
        if (m) {
          clearTimeout(timer)
          resolve(m[1])
        }
      })
    })

    const debugBase = wsUrl.replace(/^ws:/, "http:").replace(/\/devtools\/browser\/.*$/, "")
    let pageTarget: any
    let lastDebug = ""
    for (let i = 0; i < 40; i++) {
      try {
        const raw = await new Promise<string>((resolve, reject) => {
          const req = httpGet(`${debugBase}/json/list`, (res) => {
            let d = ""
            res.on("data", (c) => (d += c))
            res.on("end", () => resolve(d))
          })
          req.on("error", reject)
          req.setTimeout(1000, () => req.destroy(new Error("timeout")))
        })
        lastDebug = `body=${raw.slice(0, 200)}`
        const targets = JSON.parse(raw) as any[]
        pageTarget = targets.find((t) => t.type === "page")
        if (pageTarget?.webSocketDebuggerUrl) break
      } catch (e: any) {
        lastDebug = `err=${e?.message || e}`
      }
      await new Promise((r) => setTimeout(r, 150))
    }
    assert.ok(pageTarget?.webSocketDebuggerUrl, `Page CDP target must be available (${debugBase} -> ${lastDebug})`)

    const ws = new WebSocket(pageTarget.webSocketDebuggerUrl)
    await new Promise<void>((resolve, reject) => {
      ws.addEventListener("open", () => resolve())
      ws.addEventListener("error", (e) => reject(e))
    })

    let msgId = 0
    const pending = new Map<number, { resolve: (v: any) => void; reject: (e: any) => void }>()
    ws.addEventListener("message", (ev) => {
      const msg = JSON.parse(String(ev.data))
      if (msg.id && pending.has(msg.id)) {
        const p = pending.get(msg.id)!
        pending.delete(msg.id)
        if (msg.error) p.reject(new Error(msg.error.message))
        else p.resolve(msg.result)
      }
    })

    const cdp = (method: string, params: Record<string, unknown> = {}) =>
      new Promise<any>((resolve, reject) => {
        const id = ++msgId
        pending.set(id, { resolve, reject })
        ws.send(JSON.stringify({ id, method, params }))
      })

    const evalJs = async (expression: string) => {
      const res = await cdp("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true })
      if (res.exceptionDetails) {
        throw new Error(`Browser eval error: ${JSON.stringify(res.exceptionDetails)}`)
      }
      return res.result?.value
    }

    for (let i = 0; i < 40; i++) {
      try {
        const ok = await evalJs("document.readyState === 'complete' && !!document.getElementById('organizations')")
        if (ok) break
      } catch {
        // Page still navigating
      }
      await new Promise((r) => setTimeout(r, 150))
    }

    const axeSource = readFileSync(require.resolve("axe-core/axe.min.js"), "utf8")

    const browserHelpers = `
      const waitFor = async (fn, msg) => {
        for (let i = 0; i < 100; i++) {
          const val = fn();
          if (val) return val;
          await new Promise(r => setTimeout(r, 50));
        }
        throw new Error('Timeout waiting for: ' + msg + ' (vehStatus=' + (document.getElementById('company-vehicles-status')?.textContent || '') + ', mainStatus=' + (document.getElementById('status')?.textContent || '') + ', memStatus=' + (document.getElementById('memberships-status')?.textContent || '') + ')');
      };

      const runAxe = async (label) => {
        const axeRes = await globalThis.axe.run(document.getElementById('company-vehicles-panel'), {
          runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'] }
        });
        if (axeRes.violations.length > 0) {
          throw new Error('WCAG violations [' + label + ']: ' + JSON.stringify(axeRes.violations.map(v => ({ id: v.id, impact: v.impact, count: v.nodes.length }))));
        }
        return axeRes.passes.length + axeRes.violations.length + axeRes.incomplete.length;
      };

    `
    assert.equal(vehiclePostRequests, 0, "No vehicle POST before negative scenario")
    const negative = await evalJs(`(async () => {
      ${axeSource};
      ${browserHelpers}
      // Auto-accept confirm dialogs for archive test
      window.confirm = () => true;

      const alphaBtn = await waitFor(() => document.querySelectorAll('#organizations button').length >= 2 && [...document.querySelectorAll('#organizations button')].find(b => b.textContent.includes('Alpha Filo')), 'Alpha org button');
      alphaBtn.click();

      await waitFor(() => !document.getElementById('company-vehicles-panel').hidden && document.querySelectorAll('#company-vehicles-list li').length === 1 && document.querySelector('#company-vehicles-list li').textContent.includes('34 abc 123') && !!document.querySelector('#company-vehicles-list button'), 'Alpha seeded vehicle loaded');

      // VEH-01: equivalent P1 plate search
      const search = document.getElementById('company-vehicles-search');
      search.value = '34-ABC-123';
      search.oninput();
      if (document.querySelectorAll('#company-vehicles-list li').length !== 1) throw new Error('VEH-01 failed');
      search.value = '';
      search.oninput();

      // Open Detail Card + verify F23 authorized load enables forms, then close wipes DOM & disables forms
      document.querySelector('#company-vehicles-list button').click();
      await waitFor(() => !document.getElementById('company-vehicle-detail-card').hidden, 'Detail card open');
      await waitFor(() => !document.getElementById('company-vehicle-contact-link-form').hidden && !document.getElementById('company-vehicle-order-assign-form').hidden, 'F23 forms enabled after authorized load');
      const detailText = document.getElementById('company-vehicle-detail-fields').textContent;
      if (!detailText.includes('34ABC123')) throw new Error('Detail card missing plate_key');
      if (!document.getElementById('company-vehicle-contacts-list').textContent.includes('Ali Kaya')) throw new Error('Detail card missing contact');
      if (!document.getElementById('company-vehicle-orders-list').textContent.includes('Ön Fren Balatası')) throw new Error('Detail card missing order');
      if (!document.getElementById('company-vehicle-orders-list').textContent.includes('İptal Edildi')) throw new Error('Detail card missing order cancellation status badge');
      const checkedDetail = await runAxe('populated-list-and-detail');
      document.getElementById('company-vehicle-detail-close').click();
      if (!document.getElementById('company-vehicle-detail-card').hidden) throw new Error('Detail card did not close');
      if (document.getElementById('company-vehicle-contacts-list').children.length !== 0 || document.getElementById('company-vehicle-orders-list').children.length !== 0) throw new Error('F23 detail close did not wipe lists');
      if (!document.getElementById('company-vehicle-contact-link-form').hidden || !document.getElementById('company-vehicle-order-assign-form').hidden) throw new Error('F23 detail close did not disable forms');

      // VEH-02: reject invalid Unicode ı + scan open form with error alert
      document.getElementById('company-vehicles-create-open').click();
      await waitFor(() => !document.getElementById('company-vehicle-form').hidden, 'Create form open');
      const plateInput = document.getElementById('company-vehicle-plate');
      const error = document.getElementById('company-vehicle-form-error');
      const submit = document.getElementById('company-vehicle-submit');
      if (error.textContent !== '' || submit.disabled) throw new Error('VEH-02 initial form state invalid');
      plateInput.value = '34 ıbc 123';
      plateInput.oninput();
      submit.click();
      await waitFor(() => error.textContent === 'Plaka yalnızca İngilizce harf (A-Z), rakam, boşluk ve tire içerebilir.', 'VEH-02 exact validation error');
      const checkedFormErr = await runAxe('form-validation-error');
      return {checkedDetail, checkedFormErr};
    })()`)
    assert.ok(negative?.checkedDetail > 0 && negative?.checkedFormErr > 0, "Both negative-phase axe scans must evaluate rules")
    assert.equal(vehiclePostRequests, 0, "VEH-02 invalid plate must send zero POST requests")

    const result = await evalJs(`(async () => {
      ${browserHelpers}
      const plateInput = document.getElementById('company-vehicle-plate');
      // VEH-06: live preview + valid create
      plateInput.value = '06 def 456';
      plateInput.oninput();
      const previewText = document.getElementById('company-vehicle-plate-preview').textContent;
      if (!previewText.includes('06DEF456')) throw new Error('VEH-06 preview missing');
      document.getElementById('company-vehicle-submit').click();
      await waitFor(() => document.getElementById('company-vehicles-list').textContent.includes('06 def 456'), 'Created 06 def 456');

      // Archive (HTTP 204 No Content)
      const row = [...document.querySelectorAll('#company-vehicles-list li')].find(li => li.textContent.includes('06 def 456'));
      [...row.querySelectorAll('button')].find(b => b.textContent === 'Arşivle').click();
      await waitFor(() => !document.getElementById('company-vehicles-list').textContent.includes('06 def 456'), 'Archived 06 def 456');

      // Quote panel: create with Rehber contact -> approve -> record_send -> verified in DOM
      await waitFor(() => !document.getElementById('company-quotes-panel').hidden && !document.getElementById('company-quote-create-form').hidden, 'Quote panel ready');
      const qForm = document.getElementById('company-quote-create-form');
      const qContactSel = document.getElementById('company-quote-contact-select');
      qContactSel.value = 'dacnt_1';
      qForm.elements.title.value = 'Bakim Teklifi E2E';
      qForm.elements.item_description.value = 'Fren Seti';
      qForm.elements.unit_price_tl.value = '1200';
      qForm.querySelector('button[type="submit"]').click();
      await waitFor(() => document.getElementById('company-quotes-list').textContent.includes('Bakim Teklifi E2E'), 'Quote created in panel');
      const approveBtn = [...document.querySelectorAll('#company-quotes-list button')].find(b => b.textContent === 'Onayla');
      if (!approveBtn) throw new Error('Missing Onayla button on draft quote');
      approveBtn.click();
      await waitFor(() => document.getElementById('company-quotes-list').textContent.includes('[Onaylı]'), 'Quote approved before send');
      const sendBtn = [...document.querySelectorAll('#company-quotes-list button')].find(b => b.textContent === 'Gönderildi İşaretle');
      if (!sendBtn) throw new Error('Missing Gonderildi Isaretle button after approval');
      sendBtn.click();
      await waitFor(() => !document.getElementById('company-quote-send-form').hidden, 'Quote send form open');
      document.querySelector('#company-quote-send-form button[type="submit"]').click();
      await waitFor(() => document.getElementById('company-quotes-list').textContent.includes('[Gönderildi]'), 'Quote marked sent');

      // Archived vehicle read-only toggle + open Detay to verify read-only purchase/contact/quote state
      const archToggle = document.getElementById('company-vehicles-show-archived');
      archToggle.checked = true;
      archToggle.onchange();
      await waitFor(() => [...document.querySelectorAll('#company-vehicles-list li')].some(li => li.textContent.includes('35 ARCH 99') && li.textContent.includes('[Arşivli]')), 'Archived vehicle listed');
      const archRow = [...document.querySelectorAll('#company-vehicles-list li')].find(li => li.textContent.includes('35 ARCH 99') && li.textContent.includes('[Arşivli]'));
      [...archRow.querySelectorAll('button')].find(b => b.textContent === 'Detay').click();
      await waitFor(() => document.getElementById('company-vehicle-detail-fields').textContent.includes('Arşivli (Salt Okunur)'), 'Archived detail card opened read-only');
      await waitFor(() => document.getElementById('company-vehicle-orders-list').textContent.includes('Ön Fren Balatası'), 'Archived purchase history loaded');
      if (!document.getElementById('company-vehicle-order-assign-form').hidden) throw new Error('Order assign form must stay hidden on archived vehicle');
      if (!document.getElementById('company-vehicle-contact-link-form').hidden) throw new Error('Contact link form must stay hidden on archived vehicle');
      if (!document.getElementById('company-vehicle-quote-create-form').hidden) throw new Error('Quote create form must stay hidden on archived vehicle');
      if (document.querySelectorAll('#company-vehicle-contacts-list button').length !== 0 || document.querySelectorAll('#company-vehicle-orders-list button').length !== 0) throw new Error('Archived vehicle must not expose unlink/remove buttons');

      // Org switch clears previous org vehicles + scan empty state
      const betaBtn = [...document.querySelectorAll('#organizations button')].find(b => b.textContent.includes('Beta Lojistik'));
      betaBtn.click();
      await waitFor(() => document.getElementById('company-vehicles-list').textContent.includes('Henüz kayıtlı şirket aracı yok'), 'Org switch cleared vehicles');
      const checkedEmpty = await runAxe('empty-org-state');

      return {
        checked: checkedEmpty,
        states: ['populated-list-and-detail', 'form-validation-error', 'empty-org-state'],
        violations: []
      };
    })()`)

    assert.ok(result && result.checked > 0, "Empty-state axe scan must evaluate rules")
    assert.equal(vehiclePostRequests, 1, "Exactly one actual vehicle POST across negative and positive scenarios")
    assert.equal(expectedCreateRequests, 1, "The only vehicle POST must be the expected valid create")
    assert.equal(result.violations.length, 0, `WCAG 2.2 A/AA violations: ${JSON.stringify(result.violations)}`)
    console.log(`PASS vehicle-browser-axe.test.ts (axe_checked=${Math.max(negative.checkedDetail, negative.checkedFormErr, result.checked)}, violations=0, invalid_post=0, valid_post=1)`)
    ws.close()
  } finally {
    proc.kill()
    await Promise.race([
      new Promise<void>((r) => proc.once("exit", () => r())),
      new Promise<void>((r) => setTimeout(r, 2000)),
    ])
    server.close()
    try {
      rmSync(userDataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
    } catch {
      // Best-effort temp profile cleanup on Windows
    }
  }
}

run()
