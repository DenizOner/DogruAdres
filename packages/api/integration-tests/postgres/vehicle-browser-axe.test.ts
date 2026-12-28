/**
 * #632: Real-browser Chrome/Edge CDP + axe-core (4.14.0) WCAG 2.2 A/AA acceptance test
 * for the /organization corporate vehicle workspace (#company-vehicles-panel).
 * Zero external Playwright dependency — uses native headless browser + CDP WebSocket.
 */
import assert from "node:assert/strict"
import diagnostics from "../../../../quality/testing/diagnostics.cjs"
const { reportTestContext } = diagnostics
import { readFileSync } from "node:fs"
import { createServer } from "node:http"
import { consoleStyles } from "../../src/workspaces/shared/shell/styles"
import { organizationConsoleHtml } from "../../src/workspaces/shared/composition/html"
import { organizationConsoleScripts } from "../../src/workspaces/shared/composition/scripts"
import { ManagedChrome } from "../helpers/chrome-cdp"
import { Deadline, until } from "../helpers/timing"

type VehicleFixture = Record<string, unknown> & { id: string; organization_id: string; plate: string }
type QuoteFixture = {
  id: string
  organization_id: string
  vehicle_id?: string | null
  title: string
  status: string
  created_by_person_id: string
  approved_by_person_id: string | null
  active_version: number
  sent_at?: string
  recipient_channel?: string
  [key: string]: unknown
}
type MockQuoteGlobal = typeof globalThis & { __mockQuotes?: QuoteFixture[] }

async function run() {
  const vehiclesByOrg: Record<string, VehicleFixture[]> = {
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

  reportTestContext(null, {
    scenario: {
      name: "Vehicle workspace browser acceptance: validation, create/archive, quotes, read-only history and organization isolation",
      source: "explicit-standalone-browser-acceptance-scenario",
    },
    initialState: {
      browser: { engine: "Chromium", launchMode: "headless-CDP", axeVersion: "4.14.0" },
      server: { mode: "in-process HTTP fixture", endpoint: "/organization", csrfRequired: true },
      organizations: [
        { id: "daorg_alpha", role: "owner", vehicleCount: 1, contactCount: 1 },
        { id: "daorg_beta", role: "member", vehicleCount: 0, contactCount: 0 },
      ],
      initialVehicle: { id: "daveh_seed_1", plate: "34 abc 123", make: "VW", model: "Caddy", year: 2022 },
      requestCounters: { vehiclePostRequests: 0, expectedCreateRequests: 0 },
    },
    inputData: {
      negativeCase: { caseId: "VEH-02", plate: "34 ıbc 123", expectedValidation: "Only English letters A-Z, digits, spaces and hyphens are accepted" },
      positiveCase: { caseId: "VEH-06", plate: "06 def 456", expectedNormalizedPreview: "06DEF456" },
      quoteFlow: { title: "Bakim Teklifi E2E", itemDescription: "Fren Seti", unitPrice: 1200, contactFixture: "dacnt_1", transitions: ["draft", "approved", "sent"] },
      archiveFlow: { archivedVehicle: "35 ARCH 99", expectedMode: "read-only", forbiddenActions: ["assign order", "link contact", "create quote", "unlink contact", "remove order"] },
      organizationSwitch: { targetOrganization: "Beta Lojistik", expectedRole: "member", expectedVehicleList: "empty" },
      accessibilityScans: ["initial populated state", "detail view", "validation error", "empty organization state"],
    },
    intermediateGateResults: [],
    expected: {
      invalidVehiclePostRequests: 0,
      validVehiclePostRequests: 1,
      totalVehiclePostRequests: 1,
      quoteLifecycle: "draft -> approved -> sent",
      archivedVehicleReadOnly: true,
      organizationSwitchClearsPreviousData: true,
      wcagViolations: 0,
    },
    actual: { status: "RUNNING" },
  });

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
        // Alpha is a protected Owner fixture; mirror the server-owned
        // contacts.update capability used by the real Rehber GET endpoint.
        permissions: { contacts_update: orgId === "daorg_alpha" },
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
        // Match the real Rehber cursor contract; the quote selector refuses
        // to use a first page that lacks an explicit continuation boundary.
        page: { limit: 50, has_more: false, next_cursor: null },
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
      const quoteGlobal = globalThis as MockQuoteGlobal
      quoteGlobal.__mockQuotes ??= []
      const qList = quoteGlobal.__mockQuotes
      if (req.method === "GET") {
        const vid = u.searchParams.get("vehicle_id")
        const items = qList.filter((q) => q.organization_id === orgId && (!vid || q.vehicle_id === vid))
        res.end(JSON.stringify({
          organization_id: orgId,
          role: "owner",
          // Match the production permission projection. The session person is
          // daprs_1 while this fixture creates drafts as daper_1, so four-eyes
          // permits the separate Owner to approve the draft.
          permissions: { can_approve: orgId === "daorg_alpha" },
          settings: { default_validity_business_days: 7, default_draft_watermark: true, watermark_text: "TASLAK" },
          quotes: items.map((quote) => ({
            ...quote,
            can_approve: orgId === "daorg_alpha" && quote.created_by_person_id !== "daprs_1",
          })),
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
        // The vehicle console consumes the server-owned Policy A capability
        // projection. A plain Member keeps the baseline read/create/update
        // rights; vehicle.delete remains non-delegable without an explicit grant.
        // Alpha models a protected Owner; Beta models a plain Member.
        res.end(JSON.stringify({
          permissions: {
            vehicle_read: true,
            vehicle_create: true,
            vehicle_update: true,
            vehicle_delete: orgId === "daorg_alpha",
          },
          vehicles: out,
        }))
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
    if (u.pathname === "/organization/memberships" && req.method === "GET") {
      res.end(JSON.stringify({ memberships: [] }))
      return
    }
    res.end(JSON.stringify({}))
  })

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
  const address = server.address()
  assert.ok(address && typeof address !== "string", "The local test server must expose a TCP address")
  const port = address.port
  const baseUrl = `http://127.0.0.1:${port}/organization`
  const chrome = new ManagedChrome({ profilePrefix: "da-veh-cdp-" })

  try {
    await chrome.start({ cdpStartupTimeoutMs: 20000 })
    const cdp = <T = unknown>(method: string, params: Record<string, unknown> = {}, timeoutOrDeadline: number | Deadline = 20000, signal?: AbortSignal): Promise<T> =>
      chrome.send<T>(method, params, timeoutOrDeadline, signal)

    const evalJs = async <T = unknown>(expression: string, timeoutOrDeadline: number | Deadline = 20000, signal?: AbortSignal): Promise<T | undefined> => {
      const res = await cdp<{
        exceptionDetails?: unknown
        result?: { value?: unknown }
      }>("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true }, timeoutOrDeadline, signal)
      if (res.exceptionDetails) {
        throw new Error(`Browser eval error: ${JSON.stringify(res.exceptionDetails)}`)
      }
      return res.result?.value as T | undefined
    }

    await cdp("Page.enable")
    await cdp("Runtime.enable")
    await cdp("Page.navigate", { url: baseUrl })

    const readyDeadline = Deadline.fromTimeout(15000, "vehicle-browser-axe page readiness")
    try {
      await until(
        async ({ remainingMs }) => {
          const ok = await evalJs(
            "document.readyState === 'complete' && !!document.getElementById('organizations')",
            Math.max(250, Math.min(5000, remainingMs())),
          )
          return ok === true
        },
        readyDeadline,
        "vehicle-browser-axe page readiness",
        { intervalMs: 100 },
      )
    } finally {
      readyDeadline.dispose()
    }

    const axeSource = readFileSync(require.resolve("axe-core/axe.min.js"), "utf8")

    const browserHelpers = (phaseBudgetMs: number) => `
      const phaseEnd = performance.now() + ${Math.max(1000, Math.floor(phaseBudgetMs))};
      const waitFor = async (fn, msg, stepBudgetMs = 15000) => {
        const deadline = Math.min(phaseEnd, performance.now() + stepBudgetMs);
        while (true) {
          const val = fn();
          if (val) return val;
          const remaining = deadline - performance.now();
          if (remaining <= 0) break;
          await new Promise(r => setTimeout(r, Math.min(50, remaining)));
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
    const negativeDeadline = Deadline.fromTimeout(25000, "vehicle-browser-axe negative phase")
    let negative: { checkedDetail: number; checkedFormErr: number } | undefined
    try {
      negative = await evalJs<{ checkedDetail: number; checkedFormErr: number }>(`(async () => {
      ${axeSource};
      ${browserHelpers(Math.max(5000, negativeDeadline.remainingMs() - 1000))}
      // Auto-accept confirm dialogs for archive test
      window.confirm = () => true;

      const alphaBtn = await waitFor(() => document.querySelectorAll('#organizations button').length >= 2 && [...document.querySelectorAll('#organizations button')].find(b => b.textContent.includes('Alpha Filo')), 'Alpha org button');
      alphaBtn.click();

      await waitFor(() => !document.getElementById('company-vehicles-panel').hidden && document.querySelectorAll('#company-vehicles-list li').length === 1 && document.querySelector('#company-vehicles-list li').textContent.includes('34 abc 123') && !!document.querySelector('#company-vehicles-list button'), 'Alpha seeded vehicle loaded');
      if (![...document.querySelectorAll('#company-vehicles-list button')].some(b => b.textContent === 'Arşivle')) {
        throw new Error('Alpha Owner vehicle.delete capability must expose the archive affordance');
      }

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
    })()`, negativeDeadline, negativeDeadline.signal)
    } finally {
      negativeDeadline.dispose()
    }
    const negativeResult = negative
    assert.ok(negativeResult, "Negative browser acceptance result must be present")
    assert.ok(negativeResult.checkedDetail > 0 && negativeResult.checkedFormErr > 0, "Both negative-phase axe scans must evaluate rules")
    assert.equal(vehiclePostRequests, 0, "VEH-02 invalid plate must send zero POST requests")

    const positiveDeadline = Deadline.fromTimeout(25000, "vehicle-browser-axe positive phase")
    let result: { checked: number; states: string[]; violations: unknown[] } | undefined
    try {
      result = await evalJs<{ checked: number; states: string[]; violations: unknown[] }>(`(async () => {
      ${browserHelpers(Math.max(5000, positiveDeadline.remainingMs() - 1000))}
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
      await waitFor(() =>
        document.getElementById('company-vehicles-list').textContent.includes('Henüz kayıtlı şirket aracı yok') &&
        !document.getElementById('company-vehicles-create-open').hidden,
        'Org switch cleared vehicles and projected the Member create permission');
      if (document.getElementById('company-vehicles-create-open').hidden) {
        throw new Error('Beta Member must retain the baseline vehicle.create capability');
      }
      const checkedEmpty = await runAxe('empty-org-state');

      return {
        checked: checkedEmpty,
        states: ['populated-list-and-detail', 'form-validation-error', 'empty-org-state'],
        violations: []
      };
    })()`, positiveDeadline, positiveDeadline.signal)
    } finally {
      positiveDeadline.dispose()
    }

    assert.ok(result && result.checked > 0, "Empty-state axe scan must evaluate rules")
    assert.equal(vehiclePostRequests, 1, "Exactly one actual vehicle POST across negative and positive scenarios")
    assert.equal(expectedCreateRequests, 1, "The only vehicle POST must be the expected valid create")
    assert.equal(result.violations.length, 0, `WCAG 2.2 A/AA violations: ${JSON.stringify(result.violations)}`)
    console.log(`PASS vehicle-browser-axe.test.ts (axe_checked=${Math.max(negativeResult.checkedDetail, negativeResult.checkedFormErr, result.checked)}, violations=0, invalid_post=0, valid_post=1)`)
  } finally {
    await chrome.close()
    server.closeAllConnections?.()
    server.close()
  }
}

run()
