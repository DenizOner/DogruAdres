import assert from "node:assert/strict"
import type { B06Chrome } from "./mfa-enrollment-ui-browser"
import { pdfHexToText } from "../../src/modules/dogruadres-quote/document-renderer"

/** #779: PDFs now embed CID hex strings (Type0 Identity-H). Decode every
 * hex Tj payload through the embedded font cmap before asserting text. */
function decodePdfHexText(latin1Pdf: string): string {
  return [...latin1Pdf.matchAll(/<([0-9a-fA-F]{8,})>/g)]
    .map((m) => pdfHexToText(m[1], 400))
    .join("\n")
}

export async function verifyVehicleAndQuoteE2E(
  browser: B06Chrome,
  ctx: {
    origin: string
    q: (sql: string, params?: unknown[]) => Promise<any[]>
    organizationId: string
    organizationName?: string
    foreignOrganizationId: string
    approverBrowser?: B06Chrome
    approverPersonId?: string
  }
) {
  const { q, organizationId, foreignOrganizationId, approverBrowser, approverPersonId } = ctx
  // #779 G03: complete the test organization's official company profile
  // BEFORE any quote version is created, so version snapshots carry all
  // four fields and approve/official-export gates can pass. (Draft
  // tolerance with incomplete data is covered in unit + PG16 suites.)
  await q(
    // Tax id must NOT collide with store-ui.exec.ts stage-9 fixture
    // b22TaxId='1234567890': setting it on this active org would make
    // the later duplicate-VKN check flag that journey's first
    // application (observed ready-CI failure at store-ui.exec.ts:9611).
    "UPDATE da_organization SET legal_name='E2E Test Otomotiv Tic. Ltd. Şti.', tax_identifier='9876543210', company_phone='0216 000 00 00', official_address='E2E Merkez Mah. No:1' WHERE id=$1",
    [organizationId]
  )
  // #779 four-eyes: approval must come from a DIFFERENT real signed-in
  // protected Owner (B). Approves execute through B's real session+CSRF
  // over HTTPS; A (creator) reloads the workspace afterwards.
  async function approveViaSecondOwner(quoteIdArg: string, expectedVersion: number) {
    assert.ok(approverBrowser, "approverBrowser (second protected Owner session) is required for #779 four-eyes approve")
    const res = await approverBrowser.eval(`(async () => {
      const s = await (await fetch('/personal/session')).json();
      const r = await fetch('/organization/quotes?organization=' + encodeURIComponent(${JSON.stringify(organizationId)}) + '&quote_id=' + encodeURIComponent(${JSON.stringify(quoteIdArg)}), {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': s.csrf_token },
        body: JSON.stringify({ action: 'approve', expected_version: ${expectedVersion} })
      });
      return { status: r.status, body: await r.text() };
    })()`)
    assert.equal(res.status, 200, "Second-owner approve must succeed over real HTTPS: " + String(res.body).slice(0, 200))
    if (ctx.organizationName) {
      await browser.select(ctx.organizationName, "owner")
    }
  }
  await browser.wait("!document.getElementById('company-vehicles-panel').hidden")

  // 1. Negative client plate validation (VEH-02): Turkish 'ı' must not mutate PG16
  const beforeVehCount = Number((await q("SELECT count(*)::int n FROM da_vehicle WHERE organization_id=$1", [organizationId]))[0].n)
  await browser.click("#company-vehicles-create-open")
  await browser.wait("!document.getElementById('company-vehicle-form').hidden")
  await browser.eval(`(() => {
    const p = document.getElementById('company-vehicle-plate');
    p.value = '34 ıbc 123';
    p.oninput();
  })()`)
  await browser.click("#company-vehicle-submit")
  await browser.wait("document.getElementById('company-vehicle-form-error').textContent.includes('İngilizce harf')")
  assert.equal(Number((await q("SELECT count(*)::int n FROM da_vehicle WHERE organization_id=$1", [organizationId]))[0].n), beforeVehCount)

  // 2. Valid Vehicle create via real UI -> real CSRF/HTTP -> real PG16
  await browser.eval(`(() => {
    const p = document.getElementById('company-vehicle-plate');
    p.value = '34 DA 2026';
    p.oninput();
    document.getElementById('company-vehicle-vin').value = 'WBA2026E2E0001';
    document.getElementById('company-vehicle-vin').oninput();
    document.getElementById('company-vehicle-make').value = 'BMW';
    document.getElementById('company-vehicle-model').value = '320i';
    document.getElementById('company-vehicle-year').value = '2024';
  })()`)
  await browser.click("#company-vehicle-submit")
  await browser.wait("document.getElementById('company-vehicles-list').textContent.includes('34 DA 2026')")
  const vehRows = await q("SELECT id, plate_key, vin_key FROM da_vehicle WHERE organization_id=$1 AND plate_key='34DA2026' AND deleted_at IS NULL", [organizationId])
  assert.equal(vehRows.length, 1, "Real PG16 must persist created vehicle")
  const vehicleId = String(vehRows[0].id)

  // 3. Create active Rehber contact via real UI -> real PG16.
  // Seed 105 older active cards first so the newly-created target is beyond
  // the first 100-row API page. The quote selectors must follow every cursor.
  await browser.wait("!document.getElementById('company-contacts-panel').hidden")
  const contactPageSeed = 'qpage' + Date.now().toString(36)
  await q(
    `INSERT INTO da_org_contact
       (id, organization_id, card_kind, first_name, last_name, needs_reconciliation,
        contact_type, display_name, status, created_by_person_id, updated_by_person_id, created_at)
     SELECT 'dacnt_' || $2 || '_' || g::text, $1, 'person', 'Sayfa', 'Kontrol', false,
            'customer', 'Teklif Sayfa Kontrolü ' || g::text, 'active',
            'daprs_quote_page_seed', 'daprs_quote_page_seed',
            now() - ((106 - g)::int * interval '1 minute')
       FROM generate_series(1, 105) g
     ON CONFLICT (id) DO NOTHING`,
    [organizationId, contactPageSeed]
  )
  await browser.eval(`(() => {
    const f = document.getElementById('company-contact-form');
    f.elements.card_kind.value = 'person';
    f.elements.first_name.value = 'Ahmet';
    f.elements.last_name.value = 'Filo E2E';
    f.elements.display_name.value = 'Ahmet Filo E2E';
    f.elements.contact_type.value = 'customer';
    f.elements.business_email.value = 'ahmet-e2e@example.invalid';
    // A previous Chrome scenario may have left a Rehber filter in this
    // long-lived signed-in workspace. This acceptance case requires the
    // complete unfiltered first page containing all 105 seeded contacts.
    const search = document.getElementById('company-contacts-search');
    if (!search) throw new Error('Rehber search input is missing from the workspace');
    search.value = '';
  })()`)
  await browser.click("#company-contact-form button[type='submit']")
  // The form submits asynchronously and triggers a background list refresh.
  // Explicitly refresh the unfiltered Rehber first page so the acceptance
  // proves the visible list and its cursor control, not only a direct API call.
  await browser.click("#company-contacts-search-btn")
  await browser.wait(
    "document.getElementById('company-contacts-status').textContent !== 'Rehber yükleniyor…' && document.getElementById('company-contacts-status').textContent !== 'Devamı yükleniyor…'",
    "B06 Rehber unfiltered first-page refresh"
  )
  const firstContactPage = await browser.eval(`(async () => {
    const response = await fetch('/organization/contacts?organization_id=' + encodeURIComponent(${JSON.stringify(organizationId)}) + '&limit=50');
    const body = await response.json().catch(() => ({}));
    return {
      status: response.status,
      message: typeof body.message === "string" ? body.message : null,
      count: Array.isArray(body.contacts) ? body.contacts.length : 0,
      hasMore: body.page?.has_more === true,
      hasCursor: typeof body.page?.next_cursor === 'string' && body.page.next_cursor.length > 0,
    };
  })()`)
  assert.equal(
    firstContactPage.status,
    200,
    "Rehber first page must be readable over the real browser session; response=" +
      String(firstContactPage.message ?? "no error message")
  )
  assert.equal(firstContactPage.count, 50, "Rehber first page must contain the requested 50 records")
  assert.equal(firstContactPage.hasMore, true, "The 105 seeded records must produce a next page")
  assert.equal(firstContactPage.hasCursor, true, "Rehber must provide an opaque cursor for the next page")
  const firstPageUi = await browser.eval(`(() => {
    const list = document.getElementById('company-contacts-list');
    const search = document.getElementById('company-contacts-search');
    return {
      search: search?.value ?? null,
      status: document.getElementById('company-contacts-status')?.textContent ?? null,
      cardCount: list?.querySelectorAll('.da-card').length ?? 0,
      hasMore: !!list?.querySelector('.da-contacts-more'),
    };
  })()`)
  assert.equal(firstPageUi.search, '', "Rehber first-page acceptance must run without a stale search filter")
  assert.equal(
    firstPageUi.cardCount,
    50,
    "The real Rehber UI must render all 50 first-page cards; UI state=" + JSON.stringify(firstPageUi)
  )
  assert.equal(
    firstPageUi.hasMore,
    true,
    "The real Rehber UI must render its cursor button; UI state=" + JSON.stringify(firstPageUi)
  )
  // The Rehber UI loads 50 cards per page; follow its real cursor until the
  // newly-created contact appears (the 105 fixtures place it on page three).
  for (let pageIndex = 0; pageIndex < 5; pageIndex++) {
    // Wait for the next cursor and dispatch its UI click handler in the same
    // browser execution turn. The long-lived Chrome workspace may refresh the
    // list between separate CDP round-trips, detaching this transient button.
    const pageAction = await browser.eval(`(async () => {
      const deadline = Date.now() + 25000;
      const list = document.getElementById('company-contacts-list');
      const status = document.getElementById('company-contacts-status');
      while (Date.now() < deadline) {
        const found = list?.textContent.includes('Ahmet Filo E2E') ?? false;
        if (found) return { found: true, clicked: false, before: list?.querySelectorAll('.da-card').length ?? 0 };
        const button = list?.querySelector('.da-contacts-more');
        const loading = ['Rehber yükleniyor…', 'Devamı yükleniyor…'].includes(status?.textContent ?? '');
        const rect = button?.getBoundingClientRect();
        if (button?.isConnected && !loading && rect && rect.width > 0 && rect.height > 0 &&
            getComputedStyle(button).visibility !== 'hidden') {
          const before = list.querySelectorAll('.da-card').length;
          button.click();
          return { found: false, clicked: true, before };
        }
        await new Promise(resolve => setTimeout(resolve, 25));
      }
      return {
        found: list?.textContent.includes('Ahmet Filo E2E') ?? false,
        clicked: false,
        before: list?.querySelectorAll('.da-card').length ?? 0,
        status: status?.textContent ?? null,
        hasMore: !!list?.querySelector('.da-contacts-more')
      };
    })()`)
    if (pageAction.found) break
    assert.equal(pageAction.clicked, true, "Rehber cursor must become visible and clickable; UI state=" + JSON.stringify(pageAction))
    await browser.wait(
      "document.getElementById('company-contacts-status').textContent !== 'Rehber yükleniyor…' && document.getElementById('company-contacts-status').textContent !== 'Devamı yükleniyor…'",
      "B06 Rehber cursor page append"
    )
    const afterPage = await browser.eval(`(() => ({
      cardCount: document.getElementById('company-contacts-list')?.querySelectorAll('.da-card').length ?? 0,
      found: document.getElementById('company-contacts-list')?.textContent.includes('Ahmet Filo E2E') ?? false
    }))()`)
    assert.ok(afterPage.cardCount > pageAction.before, "Rehber cursor click must append the next page; before=" + pageAction.before + " after=" + afterPage.cardCount)
    if (afterPage.found) break
  }
  await browser.wait("document.getElementById('company-contacts-list').textContent.includes('Ahmet Filo E2E')")
  const contactRows = await q("SELECT id FROM da_org_contact WHERE organization_id=$1 AND display_name='Ahmet Filo E2E' AND deleted_at IS NULL", [organizationId])
  assert.equal(contactRows.length, 1, "Real PG16 must persist Rehber contact")
  const contactId = String(contactRows[0].id)
  // Make the target newer than all 105 synthetic cards. Rehber orders
  // contacts by (created_at ASC, id ASC), so this target must be on page 2.
  await q("UPDATE da_org_contact SET created_at = now() + interval '2 hours' WHERE id=$1 AND organization_id=$2", [contactId, organizationId])
  // This select is populated from the quote target cache, not from the
  // contact-row click helper; seeing the target proves page two was fetched.
  await browser.wait(`Array.from(document.querySelectorAll('#company-vehicle-quote-contact-select option')).some(o => o.value === ${JSON.stringify(contactId)})`)

  // 4. Link & unlink Rehber contact to Vehicle + edit Vehicle via real Detail Card UI -> PG16
  await browser.eval(`(() => {
    const row = Array.from(document.querySelectorAll('#company-vehicles-list li')).find(li => li.textContent.includes('34 DA 2026'));
    Array.from(row.querySelectorAll('button')).find(b => b.textContent === 'Detay').click();
  })()`)
  await browser.wait("!document.getElementById('company-vehicle-detail-card').hidden && !document.getElementById('company-vehicle-contact-link-form').hidden")
  const vehicleContactPicker = await browser.eval(`(() => {
    const select = document.getElementById('company-vehicle-contact-select');
    return {
      optionCount: select?.options.length ?? 0,
      hasTarget: !!select && Array.from(select.options).some(option => option.value === ${JSON.stringify(contactId)}),
    };
  })()`)
  assert.equal(
    vehicleContactPicker.hasTarget,
    true,
    "Vehicle contact selector must include Rehber contacts from every active cursor page; picker=" +
      JSON.stringify(vehicleContactPicker)
  )
  await browser.eval(`(() => {
    const select = document.getElementById('company-vehicle-contact-select');
    if (!select || !Array.from(select.options).some(option => option.value === ${JSON.stringify(contactId)})) {
      throw new Error('Vehicle contact selector is missing the target Rehber card');
    }
    select.value = ${JSON.stringify(contactId)};
  })()`)
  await browser.click("#company-vehicle-contact-link-form button[type='submit']")
  await browser.wait("document.getElementById('company-vehicle-contacts-list').textContent.includes('Ahmet Filo E2E')")
  const linkRows = await q("SELECT id FROM da_vehicle_contact_link WHERE organization_id=$1 AND vehicle_id=$2 AND contact_id=$3 AND unlinked_at IS NULL", [organizationId, vehicleId, contactId])
  assert.equal(linkRows.length, 1, "Real PG16 must persist vehicle-contact link")

  // Unlink Rehber contact from Vehicle -> verify UI & PG16
  await browser.eval(`(() => {
    const row = Array.from(document.querySelectorAll('#company-vehicle-contacts-list li')).find(li => li.textContent.includes('Ahmet Filo E2E'));
    Array.from(row.querySelectorAll('button')).find(b => b.textContent.includes('Kaldır')).click();
  })()`)
  await browser.wait("document.getElementById('company-vehicle-contacts-list').textContent.includes('[Geçmiş Bağ]')")
  const unlinkedRows = await q("SELECT id FROM da_vehicle_contact_link WHERE organization_id=$1 AND vehicle_id=$2 AND contact_id=$3 AND unlinked_at IS NULL", [organizationId, vehicleId, contactId])
  assert.equal(unlinkedRows.length, 0, "Real PG16 must mark vehicle-contact link unlinked")

  // F01: Multi-item Quote creation from Vehicle Detail Card with custom validity & watermark override -> PG16
  // Do not let a quote-list API failure collapse into an opaque 90s "B06 workspace" timeout.
  // Wait for either a ready form or a terminal status, then preserve the UI state and
  // probe the same read-only endpoint if the form never became visible.
  let vehicleQuoteWaitError: string | null = null
  try {
    await browser.wait(
      `(()=>{const form=document.getElementById('company-vehicle-quote-create-form');const status=document.getElementById('company-vehicle-quotes-status');return Boolean(form&&!form.hidden)||(Boolean(status)&&status.textContent.trim()!=='Araç teklifleri yükleniyor…');})()`,
      "Vehicle quote list reaches a ready or error state"
    )
  } catch (error) {
    vehicleQuoteWaitError = error instanceof Error ? error.message : String(error)
  }
  const vehicleQuoteUi = await browser.eval(`(async () => {
    const form = document.getElementById('company-vehicle-quote-create-form');
    const status = document.getElementById('company-vehicle-quotes-status');
    const list = document.getElementById('company-vehicle-quotes-list');
    const state = {
      detailHidden: document.getElementById('company-vehicle-detail-card')?.hidden ?? null,
      formExists: Boolean(form),
      formHidden: form?.hidden ?? null,
      formDisabled: form?.disabled ?? null,
      status: status?.textContent ?? null,
      listText: list?.textContent ?? null,
    };
    let directGet = null;
    if (!form || form.hidden) {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 8000);
      try {
        const response = await fetch(
          '/organization/quotes?organization=' + encodeURIComponent(${JSON.stringify(organizationId)}) +
            '&vehicle_id=' + encodeURIComponent(${JSON.stringify(vehicleId)}),
          { credentials: 'same-origin', signal: controller.signal }
        );
        let body = null;
        try { body = await response.json(); } catch {}
        directGet = {
          httpStatus: response.status,
          ok: response.ok,
          message: typeof body?.message === 'string' ? body.message : null,
          quoteCount: Array.isArray(body?.quotes) ? body.quotes.length : null,
          hasSettings: Boolean(body?.settings),
          responseKeys: body && typeof body === 'object' && !Array.isArray(body) ? Object.keys(body).sort() : [],
        };
      } catch (error) {
        directGet = {
          errorName: error instanceof Error ? error.name : null,
          error: error instanceof Error ? error.message : String(error),
        };
      } finally {
        clearTimeout(timeout);
      }
    }
    return { ...state, directGet };
  })()`);
  assert.equal(
    vehicleQuoteWaitError,
    null,
    "Vehicle quote list did not reach a ready or error state; ui=" + JSON.stringify(vehicleQuoteUi)
  )
  assert.equal(
    vehicleQuoteUi.formHidden,
    false,
    "Vehicle quote creation form must be visible after quote-list load; ui=" + JSON.stringify(vehicleQuoteUi)
  )
  await browser.click("#company-vehicle-quote-add-item")
  await browser.eval(`(() => {
    const f = document.getElementById('company-vehicle-quote-create-form');
    f.elements.title.value = 'Arac Karti Coklu Teklif';
    f.elements.validity_business_days.value = '14';
    f.elements.draft_watermark_enabled.checked = false;
    f.elements.watermark_text.value = 'OZEL';
    f.elements.notes.value = 'Arac karti ozel notu';
    const rows = f.querySelectorAll('.da-quote-item-row');
    rows[0].querySelector('[name="item_description"]').value = 'Periyodik Bakim';
    rows[0].querySelector('[name="part_code"]').value = 'BAK-100';
    rows[0].querySelector('[name="quantity"]').value = '1';
    rows[0].querySelector('[name="unit_price_tl"]').value = '1200.00';
    rows[1].querySelector('[name="item_description"]').value = 'Hava Filtresi';
    rows[1].querySelector('[name="quantity"]').value = '2';
    rows[1].querySelector('[name="unit_price_tl"]').value = '150.00';
  })()`)
  await browser.click("#company-vehicle-quote-create-form button[type='submit']")
  await browser.wait("document.getElementById('company-vehicle-quotes-list').textContent.includes('Arac Karti Coklu Teklif')")
  const vehQuoteRows = await q("SELECT id, vehicle_id, validity_business_days, draft_watermark_enabled, watermark_text, total_kurus FROM da_quote WHERE organization_id=$1 AND title='Arac Karti Coklu Teklif' AND deleted_at IS NULL", [organizationId])
  assert.equal(vehQuoteRows.length, 1, "Vehicle Card multi-item quote must persist in PG16")
  assert.equal(vehQuoteRows[0].vehicle_id, vehicleId)
  assert.equal(Number(vehQuoteRows[0].validity_business_days), 14)
  assert.equal(vehQuoteRows[0].draft_watermark_enabled, false)
  assert.equal(vehQuoteRows[0].watermark_text, "OZEL")
  assert.equal(Number(vehQuoteRows[0].total_kurus), 180000, "Vehicle Card 2-item total with 20% KDV must be 1800.00 TRY (180000 kurus)")

  // Edit Vehicle via Detail Card -> verify PG16
  await browser.click("#company-vehicle-detail-edit")
  await browser.wait("!document.getElementById('company-vehicle-form').hidden")
  await browser.eval(`(() => {
    document.getElementById('company-vehicle-label').value = 'E2E Guncel Etiket';
  })()`)
  await browser.click("#company-vehicle-submit")
  await browser.wait("document.getElementById('company-vehicles-list').textContent.includes('E2E Guncel Etiket')")
  const [editedVeh] = await q("SELECT label FROM da_vehicle WHERE id=$1", [vehicleId])
  assert.equal(editedVeh.label, "E2E Guncel Etiket", "Edited vehicle label must persist in PG16")

  // 5. Negative Policy A / target / approval / concurrency checks against real HTTP routes
  const neg = await browser.eval(`(async () => {
    const s = await (await fetch('/personal/session')).json();
    const h = { 'Content-Type': 'application/json', 'X-CSRF-Token': s.csrf_token };
    const noTarget = await fetch('/organization/quotes?organization=' + encodeURIComponent(${JSON.stringify(organizationId)}), {
      method: 'POST', headers: h, body: JSON.stringify({ title: 'No Target', items: [{ description: 'Item', quantity: 1, unit_price_kurus: 100 }] })
    });
    const foreignCreate = await fetch('/organization/quotes?organization=' + encodeURIComponent(${JSON.stringify(foreignOrganizationId)}), {
      method: 'POST', headers: h, body: JSON.stringify({ vehicle_id: ${JSON.stringify(vehicleId)}, title: 'Foreign', items: [{ description: 'Item', quantity: 1, unit_price_kurus: 100 }] })
    });
    const foreignExport = await fetch('/organization/quotes/export?organization=' + encodeURIComponent(${JSON.stringify(foreignOrganizationId)}) + '&quote_id=daqt_nonexistent&format=pdf');
    return { noTargetStatus: noTarget.status, foreignCreateStatus: foreignCreate.status, foreignExportStatus: foreignExport.status };
  })()`)
  assert.equal(neg.noTargetStatus, 400, "Quote without target must return HTTP 400")
  assert.equal(neg.foreignCreateStatus, 403, "Foreign-org quote create must return HTTP 403")
  assert.equal(neg.foreignExportStatus, 403, "Foreign-org quote export must return HTTP 403 (no 404 oracle)")

  // 6. F03: Verify production UI synchronization populated #company-quote-vehicle-select WITHOUT test-side DOM option creation
  await browser.wait(`Array.from(document.querySelectorAll('#company-quote-vehicle-select option')).some(o => o.value === ${JSON.stringify(vehicleId)})`)
  await browser.eval(`(() => {
    const btn = Array.from(document.querySelectorAll('#company-contacts-list button')).find(b => b.getAttribute('aria-label')?.includes('Ahmet Filo E2E'));
    btn.click();
  })()`)
  await browser.wait("!document.getElementById('company-quote-create-form').hidden")
  await browser.click("#company-quote-add-item")
  const selectedVeh = await browser.eval(`(() => {
    const f = document.getElementById('company-quote-create-form');
    f.elements.vehicle_id.value = ${JSON.stringify(vehicleId)};
    f.elements.title.value = 'E2E Coklu Kalem Teklifi';
    f.elements.validity_business_days.value = '10';
    f.elements.notes.value = 'E2E ozel notu';
    const rows = f.querySelectorAll('.da-quote-item-row');
    rows[0].querySelector('[name="item_description"]').value = 'Fren Balatasi';
    rows[0].querySelector('[name="part_code"]').value = 'OEM-1';
    rows[0].querySelector('[name="quantity"]').value = '2';
    rows[0].querySelector('[name="unit_price_tl"]').value = '500.00';
    rows[1].querySelector('[name="item_description"]').value = 'Yag Filtresi';
    rows[1].querySelector('[name="quantity"]').value = '1';
    rows[1].querySelector('[name="unit_price_tl"]').value = '250.50';
    return f.elements.vehicle_id.value;
  })()`)
  assert.equal(selectedVeh, vehicleId, "Quote create form must select newly created vehicleId")
  await browser.click("#company-quote-create-form button[type='submit']")
  await browser.wait("document.getElementById('company-quotes-list').textContent.includes('E2E Coklu Kalem Teklifi')")

  const qRows = await q("SELECT id, quote_number, status, active_version, total_kurus, vehicle_id FROM da_quote WHERE organization_id=$1 AND title='E2E Coklu Kalem Teklifi' AND deleted_at IS NULL", [organizationId])
  assert.equal(qRows.length, 1, "Real PG16 must persist multi-item quote")
  assert.equal(qRows[0].vehicle_id, vehicleId, "Real PG16 must persist selected vehicle_id on quote")
  assert.equal(qRows[0].status, "draft")
  assert.equal(Number(qRows[0].active_version), 1)
  const quoteId = String(qRows[0].id)

  // Verify raw daper_* IDs are NOT leaked in UI
  assert.equal(await browser.eval("document.getElementById('company-quotes-list').textContent.includes('daper_')"), false, "UI must never render raw daper_* IDs")

  // #779 four-eyes negative: creator A cannot approve own quote (real HTTP 403)
  const selfApprove = await browser.eval(`(async () => {
    const s = await (await fetch('/personal/session')).json();
    const r = await fetch('/organization/quotes?organization=' + encodeURIComponent(${JSON.stringify(organizationId)}) + '&quote_id=' + encodeURIComponent(${JSON.stringify(quoteId)}), {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': s.csrf_token },
      body: JSON.stringify({ action: 'approve', expected_version: 1 })
    });
    return { status: r.status, body: await r.text() };
  })()`)
  assert.equal(selfApprove.status, 403, "Creator self-approve must be denied (four-eyes): " + String(selfApprove.body).slice(0, 200))

  // Approve -> Send -> Edit (creates v2 draft) -> Re-approve -> Export PDF/JPG -> Clone
  await approveViaSecondOwner(quoteId, 1)
  await browser.wait("document.getElementById('company-quotes-list').textContent.includes('[Onaylı]')")
  const [approvedRow] = await q("SELECT status, approved_version, approved_by_person_id FROM da_quote WHERE id=$1", [quoteId])
  assert.equal(approvedRow.status, "approved")
  assert.equal(Number(approvedRow.approved_version), 1)
  assert.ok(approvedRow.approved_by_person_id)
  if (approverPersonId) {
    assert.equal(approvedRow.approved_by_person_id, approverPersonId, "Approval must be attributed to the second Owner, not the creator")
  }

  await browser.eval(`(() => {
    const row = Array.from(document.querySelectorAll('#company-quotes-list li')).find(li => li.textContent.includes('E2E Coklu Kalem Teklifi'));
    Array.from(row.querySelectorAll('button')).find(b => b.textContent === 'Gönderildi İşaretle').click();
  })()`)
  await browser.wait("!document.getElementById('company-quote-send-form').hidden")
  await browser.eval(`(() => {
    const f = document.getElementById('company-quote-send-form');
    f.elements.recipient_channel.value = 'whatsapp';
  })()`)
  await browser.click("#company-quote-send-form button[type='submit']")
  await browser.wait("document.getElementById('company-quotes-list').textContent.includes('[Gönderildi]')")

  // Expiry is derived for reads. Persisted lifecycle status remains sent;
  // the quote list exposes effective_status=expired without writing a transition.
  await q("UPDATE da_quote SET valid_until = now() - interval '1 day' WHERE id=$1", [quoteId])
  await q("UPDATE da_quote_version SET valid_until = now() - interval '1 day' WHERE quote_id=$1 AND version_number=1", [quoteId])
  const expiryProjection = await browser.eval(`(async () => {
    const response = await fetch('/organization/quotes?organization=' + encodeURIComponent(${JSON.stringify(organizationId)}));
    const body = await response.json().catch(() => ({}));
    const quote = (body.quotes || []).find(row => row.id === ${JSON.stringify(quoteId)});
    return { status: response.status, persistedStatus: quote?.status, effectiveStatus: quote?.effective_status };
  })()`)
  assert.equal(expiryProjection.status, 200)
  assert.equal(expiryProjection.persistedStatus, "sent")
  assert.equal(expiryProjection.effectiveStatus, "expired")

  // Explicitly renew using the SAME 10-business-day value as the stored quote.
  // This is a real PG16 + browser path, not a service-only mock.
  // Edit quote items, quantity, and price -> creates v2 draft, clears approval, and recalculates persisted totals
  await browser.eval(`(() => {
    const row = Array.from(document.querySelectorAll('#company-quotes-list li')).find(li => li.textContent.includes('E2E Coklu Kalem Teklifi'));
    Array.from(row.querySelectorAll('button')).find(b => b.textContent === 'Düzenle / Yeni Sürüm').click();
  })()`)
  await browser.wait("!document.getElementById('company-quote-edit-form').hidden")
  await browser.eval(`(() => {
    const f = document.getElementById('company-quote-edit-form');
    f.elements.title.value = 'E2E Coklu Kalem v2';
    // The stored validity is still 10 business days. Explicit renewal must
    // recalculate from today even though the numeric value is unchanged.
    f.elements.validity_business_days.value = '10';
    f.elements.renew_validity.checked = true;
    const rows = f.querySelectorAll('.da-quote-item-row');
    rows[0].querySelector('[name="quantity"]').value = '3';
    rows[0].querySelector('[name="unit_price_tl"]').value = '600.00';
  })()`)
  await browser.click("#company-quote-edit-form button[type='submit']")
  await browser.wait("document.getElementById('company-quotes-list').textContent.includes('E2E Coklu Kalem v2') && document.getElementById('company-quotes-list').textContent.includes('[Taslak]')")
  const [v2Row] = await q("SELECT status, active_version, approved_version, total_kurus FROM da_quote WHERE id=$1", [quoteId])
  assert.equal(v2Row.status, "draft")
  assert.equal(Number(v2Row.active_version), 2)
  assert.equal(v2Row.approved_version, null)
  assert.equal(Number(v2Row.total_kurus), 246060, "Recalculated v2 total_kurus (3*600 + 250.50 + 20% KDV) must persist")
  const [renewedQuote] = await q("SELECT validity_business_days, valid_until FROM da_quote WHERE id=$1", [quoteId])
  assert.equal(Number(renewedQuote.validity_business_days), 10, "Renewal must preserve the same selected business-day count")
  assert.ok(new Date(renewedQuote.valid_until).getTime() > Date.now(), "Explicit renewal must move valid_until forward from today")

  // Re-approve v2 and send using inline NEW Rehber contact creation (F02)
  await approveViaSecondOwner(quoteId, 2)
  await browser.wait("document.getElementById('company-quotes-list').textContent.includes('E2E Coklu Kalem v2') && document.getElementById('company-quotes-list').textContent.includes('(v2)') && document.getElementById('company-quotes-list').textContent.includes('[Onaylı]')")
  await browser.eval(`(() => {
    const row = Array.from(document.querySelectorAll('#company-quotes-list li')).find(li => li.textContent.includes('E2E Coklu Kalem v2'));
    Array.from(row.querySelectorAll('button')).find(b => b.textContent === 'Gönderildi İşaretle').click();
  })()`)
  await browser.wait("!document.getElementById('company-quote-send-form').hidden")
  await browser.click("#company-quote-send-new-contact-toggle")
  await browser.wait("!document.getElementById('company-quote-send-new-contact-panel').hidden")
  await browser.eval(`(() => {
    const f = document.getElementById('company-quote-send-form');
    f.elements.recipient_channel.value = 'email';
    f.elements.new_contact_display_name.value = 'Veli Yeni Rehber';
    f.elements.new_contact_type.value = 'customer';
    f.elements.new_contact_email.value = 'veli-e2e@example.invalid';
  })()`)
  await browser.click("#company-quote-send-new-contact-save")
  await browser.wait("document.getElementById('company-quote-send-new-contact-panel').hidden && document.getElementById('company-quote-send-form').elements.recipient_name.value === 'Veli Yeni Rehber'")
  // Contact creation must NOT auto-mark quote as sent
  const [preSendV2] = await q("SELECT status, approved_version FROM da_quote WHERE id=$1", [quoteId])
  assert.equal(preSendV2.status, "approved", "Creating Rehber contact during send must not auto-mark quote sent")
  assert.equal(Number(preSendV2.approved_version), 2)
  await browser.click("#company-quote-send-form button[type='submit']")
  await browser.wait("document.getElementById('company-quotes-list').textContent.includes('[Gönderildi]')")
  const [newContactRow] = await q("SELECT id FROM da_org_contact WHERE organization_id=$1 AND display_name='Veli Yeni Rehber' AND deleted_at IS NULL", [organizationId])
  assert.ok(newContactRow?.id, "New Rehber contact created during send must persist in PG16")
  const [sentV2] = await q("SELECT status, recipient_contact_id, recipient_name, target_contact_id, target_name, approved_version FROM da_quote WHERE id=$1", [quoteId])
  assert.equal(sentV2.status, "sent")
  // #779 G02: sending to Veli must NOT move the commercial target; the
  // send recipient lives only on the append-only da_quote_send row.
  assert.equal(sentV2.target_contact_id, contactId, "Quote target must remain Ahmet after send to Veli")
  assert.equal(sentV2.recipient_contact_id, contactId, "Legacy recipient mirror must remain the target, not the send recipient")
  assert.notEqual(sentV2.recipient_name, "Veli Yeni Rehber")
  assert.equal(Number(sentV2.approved_version), 2)
  const v2SendRows = await q("SELECT recipient_contact_id, recipient_name FROM da_quote_send WHERE quote_id=$1 AND version_number=2 AND deleted_at IS NULL", [quoteId])
  assert.equal(v2SendRows.length, 1, "Exactly one v2 send row must exist")
  assert.equal(v2SendRows[0].recipient_contact_id, newContactRow.id, "v2 send recipient must be Veli on the send row")
  assert.equal(v2SendRows[0].recipient_name, "Veli Yeni Rehber")
  // #779 G01: v2 vehicle snapshot froze the vehicle identity at v2 creation.
  const [liveVehicle] = await q("SELECT plate, vin FROM da_vehicle WHERE id=$1", [vehicleId])
  const [v2VehicleSnap] = await q("SELECT vehicle_plate, vehicle_vin FROM da_quote_version WHERE quote_id=$1 AND version_number=2", [quoteId])
  assert.equal(v2VehicleSnap.vehicle_vin, liveVehicle.vin, "v2 snapshot VIN must equal captured vehicle VIN")
  assert.equal(v2VehicleSnap.vehicle_plate, liveVehicle.plate, "v2 snapshot plate must equal captured vehicle plate")

  // Real PDF & JPG export via authenticated session + historical v1 vs v2 content fidelity
  const exportsOk = await browser.eval(`(async () => {
    const dec = new TextDecoder('latin1');
    const pdfRes = await fetch('/organization/quotes/export?organization=' + encodeURIComponent(${JSON.stringify(organizationId)}) + '&quote_id=' + encodeURIComponent(${JSON.stringify(quoteId)}) + '&format=pdf&version=2');
    const pdfBuf = new Uint8Array(await pdfRes.arrayBuffer());
    const jpgRes = await fetch('/organization/quotes/export?organization=' + encodeURIComponent(${JSON.stringify(organizationId)}) + '&quote_id=' + encodeURIComponent(${JSON.stringify(quoteId)}) + '&format=jpg&version=2');
    const jpgBuf = new Uint8Array(await jpgRes.arrayBuffer());
    const v1PdfRes = await fetch('/organization/quotes/export?organization=' + encodeURIComponent(${JSON.stringify(organizationId)}) + '&quote_id=' + encodeURIComponent(${JSON.stringify(quoteId)}) + '&format=pdf&version=1');
    const v1PdfBuf = new Uint8Array(await v1PdfRes.arrayBuffer());
    return {
      pdfStatus: pdfRes.status, pdfMagic: String.fromCharCode(...pdfBuf.slice(0, 5)), pdfText: dec.decode(pdfBuf),
      jpgStatus: jpgRes.status, jpgSoi: jpgBuf[0] === 0xff && jpgBuf[1] === 0xd8,
      v1PdfStatus: v1PdfRes.status, v1PdfText: dec.decode(v1PdfBuf),
      nosniff: pdfRes.headers.get('x-content-type-options'),
      cache: pdfRes.headers.get('cache-control')
    };
  })()`)
  assert.equal(exportsOk.pdfStatus, 200)
  assert.equal(exportsOk.pdfMagic, "%PDF-")
  const pdfDecoded = decodePdfHexText(exportsOk.pdfText)
  assert.ok(pdfDecoded.includes("E2E Coklu Kalem v2"), "v2 PDF must render v2 title")
  // #779 G02: the document addressee is the version TARGET (Ahmet), not
  // the v2 send recipient (Veli); G01: full VIN from the snapshot.
  assert.ok(pdfDecoded.includes("Ahmet Filo E2E"), "v2 PDF must render the target (Ahmet), not the send recipient")
  assert.ok(pdfDecoded.includes("WBA2026E2E0001"), "v2 PDF must render the full snapshot VIN")
  assert.equal(exportsOk.jpgStatus, 200)
  assert.equal(exportsOk.jpgSoi, true)
  assert.equal(exportsOk.v1PdfStatus, 200)
  const v1PdfDecoded = decodePdfHexText(exportsOk.v1PdfText)
  assert.ok(v1PdfDecoded.includes("E2E Coklu Kalem Teklifi"), "Historical v1 PDF must preserve v1 title")
  assert.ok(v1PdfDecoded.includes("Ahmet Filo E2E"), "Historical v1 PDF must preserve v1 recipient")
  assert.equal(exportsOk.nosniff, "nosniff")

  // Quote cloning -> creates draft clone with org defaults & cloned_from_quote_id
  await browser.eval(`(() => {
    const row = Array.from(document.querySelectorAll('#company-quotes-list li')).find(li => li.textContent.includes('E2E Coklu Kalem v2'));
    Array.from(row.querySelectorAll('button')).find(b => b.textContent === 'Kopyala').click();
  })()`)
  await browser.wait("document.getElementById('company-quotes-list').textContent.includes('(Kopya)')")
  const cloneRows = await q("SELECT id, status, cloned_from_quote_id FROM da_quote WHERE organization_id=$1 AND cloned_from_quote_id=$2 AND deleted_at IS NULL", [organizationId, quoteId])
  assert.equal(cloneRows.length, 1, "Cloned quote must persist with cloned_from_quote_id")
  assert.equal(cloneRows[0].status, "draft")

  // #779 Slice 2 additions: JPG v1 fidelity, Turkish PDF, settings save,
  // draft delete, expiry approve-block, archived-target clone block,
  // >100 pagination, send-history read surface, positive display names.
  const s2 = await browser.eval(`(async () => {
    const s = await (await fetch('/personal/session')).json();
    const h = { 'Content-Type': 'application/json', 'X-CSRF-Token': s.csrf_token };
    const org = ${JSON.stringify(organizationId)};
    const contactId = ${JSON.stringify(contactId)};
    const vehicleId = ${JSON.stringify(vehicleId)};
    const out = {};
    // JPG v1 vs v2 distinctness
    const j1 = new Uint8Array(await (await fetch('/organization/quotes/export?organization=' + encodeURIComponent(org) + '&quote_id=' + encodeURIComponent(${JSON.stringify(quoteId)}) + '&format=jpg&version=1')).arrayBuffer());
    const j2 = new Uint8Array(await (await fetch('/organization/quotes/export?organization=' + org + '&quote_id=' + encodeURIComponent(${JSON.stringify(quoteId)}) + '&format=jpg&version=2')).arrayBuffer());
    out.jpgV1Soi = j1[0] === 0xff && j1[1] === 0xd8;
    out.jpgVersionsDiffer = j1.length !== j2.length || j1.some((b, i) => b !== j2[i]);
    // Settings save via real route (owner-admin only)
    const setRes = await fetch('/organization/quotes?organization=' + encodeURIComponent(org), { method: 'POST', headers: h, body: JSON.stringify({ action: 'update_settings', default_validity_business_days: 9, default_draft_watermark: true, watermark_text: 'TASLAK-E2E' }) });
    out.settingsStatus = setRes.status;
    // Turkish quote create + PDF
    const trCreate = await fetch('/organization/quotes?organization=' + encodeURIComponent(org), { method: 'POST', headers: h, body: JSON.stringify({ vehicle_id: vehicleId, recipient_contact_id: contactId, title: 'Şekerpınar Ğüşıİöç Teklifi', items: [{ description: 'Ön Fren Balatası ğüşıİöç', quantity: 1, unit_price_kurus: 10000, tax_rate_bps: 2000 }] }) });
    const trBody = await trCreate.json().catch(() => ({}));
    out.turkishCreateStatus = trCreate.status;
    out.turkishQuoteId = trBody?.quote?.id || null;
    if (out.turkishQuoteId) {
      const dec = new TextDecoder('latin1');
      const pdfBuf = new Uint8Array(await (await fetch('/organization/quotes/export?organization=' + org + '&quote_id=' + out.turkishQuoteId + '&format=pdf')).arrayBuffer());
      out.turkishPdfText = dec.decode(pdfBuf);
      // Draft delete flow (own draft, then PG soft-delete asserted in Node)
      const delRes = await fetch('/organization/quotes?organization=' + org + '&quote_id=' + out.turkishQuoteId, { method: 'DELETE', headers: h });
      out.deleteStatus = delRes.status;
    }
    // Send-history read surface for main quote (v1 whatsapp manual send)
    const histRes = await fetch('/organization/quotes?organization=' + org + '&quote_id=' + encodeURIComponent(${JSON.stringify(quoteId)}) + '&sends=1');
    const histBody = await histRes.json().catch(() => ({}));
    const sends = histBody?.quote_sends?.[${JSON.stringify(quoteId)}] || [];
    out.sendHistoryCount = sends.length;
    out.sendLeaksPersonId = JSON.stringify(sends).includes('daper_');
    out.sendChannels = sends.map((x) => x.recipient_channel);
    return out;
  })()`)
  assert.equal(s2.jpgV1Soi, true, "Historical v1 JPG must be a valid JPEG")
  assert.equal(s2.jpgVersionsDiffer, true, "v1/v2 JPG bytes must differ (version fidelity)")
  assert.equal(s2.settingsStatus, 200, "Owner settings save must succeed")
  assert.equal(s2.turkishCreateStatus, 201, "Turkish-title quote create must succeed")
  assert.ok(s2.turkishQuoteId, "Turkish quote id returned")
  const turkishDecoded = decodePdfHexText(s2.turkishPdfText)
  assert.ok(turkishDecoded.includes("Şekerpınar Ğüşıİöç Teklifi"), "Turkish PDF must preserve Turkish title characters")
  assert.ok(turkishDecoded.includes("Ön Fren Balatası ğüşıİöç"), "Turkish PDF must preserve Turkish item description")
  assert.equal(s2.deleteStatus, 200, "Draft delete via API must succeed")
  assert.ok(s2.sendHistoryCount >= 2, "Send history must contain v1+v2 sends, got " + s2.sendHistoryCount)
  assert.ok(s2.sendChannels.includes("whatsapp"), "v1 whatsapp send retained in history")
  assert.equal(s2.sendLeaksPersonId, false, "Send history must not leak raw person ids")
  const [settingsRow] = await q("SELECT default_validity_business_days, watermark_text FROM da_quote_org_settings WHERE organization_id=$1 AND deleted_at IS NULL ORDER BY updated_at DESC LIMIT 1", [organizationId])
  assert.equal(Number(settingsRow.default_validity_business_days), 9)
  assert.equal(settingsRow.watermark_text, "TASLAK-E2E")
  const [deletedRow] = await q("SELECT deleted_at FROM da_quote WHERE id=$1", [s2.turkishQuoteId])
  assert.ok(deletedRow.deleted_at, "Deleted draft must be soft-deleted in PG16")

  // Expiry block + archived-clone block + pagination seed (SQL fixture)
  const [creatorRow] = await q("SELECT created_by_person_id FROM da_quote WHERE id=$1", [quoteId])
  const expCreate = await browser.eval(`(async () => {
    const s = await (await fetch('/personal/session')).json();
    const h = { 'Content-Type': 'application/json', 'X-CSRF-Token': s.csrf_token };
    const r = await fetch('/organization/quotes?organization=' + encodeURIComponent(${JSON.stringify(organizationId)}), { method: 'POST', headers: h, body: JSON.stringify({ vehicle_id: ${JSON.stringify(vehicleId)}, title: 'Expiry Probe', validity_business_days: 1, items: [{ description: 'Probe', quantity: 1, unit_price_kurus: 100 }] }) });
    const b = await r.json().catch(() => ({}));
    return { status: r.status, id: b?.quote?.id || null };
  })()`)
  assert.equal(expCreate.status, 201)
  assert.ok(expCreate.id)
  await q("UPDATE da_quote SET valid_until = now() - interval '1 day' WHERE id=$1", [expCreate.id])
  await q("UPDATE da_quote_version SET valid_until = now() - interval '1 day' WHERE quote_id=$1 AND version_number = 1", [expCreate.id])
  if (!approverBrowser) throw new Error("approverBrowser required for expiry probe")
  const expiredApprove = await approverBrowser.eval(`(async () => {
    const s = await (await fetch('/personal/session')).json();
    const r = await fetch('/organization/quotes?organization=' + encodeURIComponent(${JSON.stringify(organizationId)}) + '&quote_id=' + encodeURIComponent(${JSON.stringify(expCreate.id)}), { method: 'PATCH', headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': s.csrf_token }, body: JSON.stringify({ action: 'approve', expected_version: 1 }) });
    return { status: r.status, body: await r.text() };
  })()`)
  assert.equal(expiredApprove.status, 409, "Expired quote approve must be blocked: " + String(expiredApprove.body).slice(0, 200))

  // Archived-target clone block: throwaway contact archived after quote create
  const archProbe = await browser.eval(`(async () => {
    const s = await (await fetch('/personal/session')).json();
    const h = { 'Content-Type': 'application/json', 'X-CSRF-Token': s.csrf_token };
    const org = ${JSON.stringify(organizationId)};
    const cRes = await fetch('/organization/contacts', { method: 'POST', headers: h, body: JSON.stringify({ organization_id: org, card_kind: 'person', first_name: 'Arsiv', last_name: 'Probe', display_name: 'Arsiv Probe', contact_type: 'customer', business_email: 'arsiv-probe@example.invalid', client_mutation_id: 'e2e-arch-probe' }) });
    const cBody = await cRes.json().catch(() => ({}));
    const cid = cBody?.contact?.id || cBody?.id || null;
    if (!cid) return { stage: 'contact', status: cRes.status, body: JSON.stringify(cBody).slice(0, 200) };
    const qRes = await fetch('/organization/quotes?organization=' + org, { method: 'POST', headers: h, body: JSON.stringify({ recipient_contact_id: cid, title: 'Arsiv Klon Probe', items: [{ description: 'Probe', quantity: 1, unit_price_kurus: 100 }] }) });
    const qBody = await qRes.json().catch(() => ({}));
    return { stage: 'done', contactId: cid, quoteId: qBody?.quote?.id || null, quoteStatus: qRes.status };
  })()`)
  assert.equal(archProbe.stage, "done", "Archived-clone probe setup failed: " + JSON.stringify(archProbe))
  assert.ok(archProbe.quoteId)
  await q("UPDATE da_org_contact SET status='archived' WHERE id=$1", [archProbe.contactId])
  const archClone = await browser.eval(`(async () => {
    const s = await (await fetch('/personal/session')).json();
    const r = await fetch('/organization/quotes?organization=' + encodeURIComponent(${JSON.stringify(organizationId)}), { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': s.csrf_token }, body: JSON.stringify({ action: 'clone', source_quote_id: ${JSON.stringify(archProbe.quoteId)} }) });
    return { status: r.status, body: await r.text() };
  })()`)
  assert.equal(archClone.status, 409, "Clone with archived target must be rejected: " + String(archClone.body).slice(0, 200))

  // #779 G02+G04 (supersedes the Slice 3 recipient-filter proof): the
  // Rehber detail history unions TARGET and SEND-RECIPIENT relations
  // into one card per quote. Ahmet (target, also v1 send recipient)
  // sees the main quote as target/both; Veli (v2 send recipient only)
  // sees it as recipient; an unknown contact id is an org-scoped 404.
  const contactHistory = await browser.eval(`(async () => {
    const org = ${JSON.stringify(organizationId)};
    const dAhmet = await (await fetch('/organization/contacts/' + encodeURIComponent(${JSON.stringify(contactId)}) + '/detail?organization=' + encodeURIComponent(org) + '&limit=100')).json().catch(() => ({}));
    const dVeli = await (await fetch('/organization/contacts/' + encodeURIComponent(${JSON.stringify(newContactRow.id)}) + '/detail?organization=' + encodeURIComponent(org) + '&limit=100')).json().catch(() => ({}));
    const rUnknown = await fetch('/organization/contacts/dacnt_unknown_slice3/detail?organization=' + encodeURIComponent(org));
    const findMain = (d) => (Array.isArray(d?.quote_history) ? d.quote_history.find((x) => x.id === ${JSON.stringify(quoteId)}) : null);
    const ahmetMain = findMain(dAhmet);
    const veliMain = findMain(dVeli);
    return {
      ahmetRelation: ahmetMain?.relation || null,
      ahmetSendCount: ahmetMain ? (ahmetMain.sends || []).length : -1,
      veliRelation: veliMain?.relation || null,
      unknownStatus: rUnknown.status,
    };
  })()`)
  assert.ok(contactHistory.ahmetRelation === "target" || contactHistory.ahmetRelation === "both", "Ahmet detail history must show the main quote as target/both, got " + contactHistory.ahmetRelation)
  assert.ok(contactHistory.ahmetSendCount >= 1, "Ahmet was the v1 send recipient; sends must be listed under his card")
  assert.equal(contactHistory.veliRelation, "recipient", "Veli detail history must show the main quote as send-recipient relation")
  assert.equal(contactHistory.unknownStatus, 404, "Unknown contact detail must be an org-scoped 404 (no cross-tenant leak)")

  // >100 pagination: seed 105 rows, page 2 via real HTTP list
  await q(
    `INSERT INTO da_quote (id, organization_id, vehicle_id, quote_number, title, status, currency, subtotal_kurus, tax_kurus, total_kurus, validity_business_days, valid_until, draft_watermark_enabled, watermark_text, recipient_contact_id, active_version, created_by_person_id, created_at, updated_at)
     SELECT 'daqt_seed_' || g, $1, $2, 'TKL-2099-' || lpad(g::text, 4, '0'), 'Seed ' || g, 'draft', 'TRY', 0, 0, 0, 7, now() + interval '7 days', true, 'TASLAK', $3, 1, $4, now() + (g || ' seconds')::interval, now()
     FROM generate_series(1, 105) g`,
    [organizationId, vehicleId, contactId, creatorRow.created_by_person_id]
  )
  const page2 = await browser.eval(`(async () => {
    const r = await fetch('/organization/quotes?organization=' + encodeURIComponent(${JSON.stringify(organizationId)}) + '&limit=100&offset=105');
    const b = await r.json().catch(() => ({}));
    return { status: r.status, total: b.total, count: Array.isArray(b.quotes) ? b.quotes.length : -1, has_more: b.has_more };
  })()`)
  assert.equal(page2.status, 200)
  assert.ok(page2.total >= 110, "Seeded pagination total must exceed 100, got " + page2.total)
  assert.ok(page2.count >= 5, "Page beyond 100 must return seeded rows, got " + page2.count)
  await q("UPDATE da_quote SET deleted_at = now() WHERE id LIKE 'daqt_seed_%' AND organization_id=$1", [organizationId])

  // #805 GAP residual R1 closure: >100-send keyset pagination over REAL
  // HTTP — append 105 sends through the real record_send API, then walk
  // sends pages via sends_cursor asserting completeness/no-duplication
  // through the generated-list $or passthrough (not just stubs).
  const keysetWalk = await browser.eval(`(async () => {
    const s = await (await fetch('/personal/session')).json();
    const h = { 'Content-Type': 'application/json', 'X-CSRF-Token': s.csrf_token };
    const org = ${JSON.stringify(organizationId)};
    const qid = ${JSON.stringify(quoteId)};
    let created = 0;
    for (let i = 0; i < 105; i++) {
      const r = await fetch('/organization/quotes?organization=' + encodeURIComponent(org) + '&quote_id=' + encodeURIComponent(qid), { method: 'PATCH', headers: h, body: JSON.stringify({ action: 'record_send', recipient_name: 'Olcek-' + i, recipient_contact_id: ${JSON.stringify(newContactRow.id)}, recipient_channel: 'manual', expected_version: 2, idempotency_key: 'b22-keyset-' + i }) });
      if (r.status !== 200) return { stage: 'send', i, status: r.status };
      created++;
    }
    const seen = [];
    let cursor = null;
    let pages = 0;
    while (true) {
      const url = '/organization/quotes?organization=' + encodeURIComponent(org) + '&quote_id=' + encodeURIComponent(qid) + '&sends=1&sends_limit=100' + (cursor ? '&sends_cursor=' + encodeURIComponent(cursor) : '');
      const b = await (await fetch(url)).json().catch(() => ({}));
      const pg = b?.quote_sends_page?.[qid];
      if (!pg) return { stage: 'page', pages };
      for (const s of pg.sends) seen.push(s.recipient_name);
      pages++;
      if (!pg.has_more) break;
      cursor = pg.next_cursor;
      if (pages > 5) return { stage: 'runaway', pages };
    }
    return { stage: 'done', created, pages, total: seen.length, unique: new Set(seen).size, hasOlcek99: seen.includes('Olcek-99'), hasOlcek0: seen.includes('Olcek-0') };
  })()`)
  assert.equal(keysetWalk.stage, "done", "Keyset walk failed: " + JSON.stringify(keysetWalk))
  assert.equal(keysetWalk.created, 105)
  assert.equal(keysetWalk.pages, 2, "107 sends at limit=100 must span exactly 2 keyset pages")
  assert.ok(keysetWalk.total >= 107, "Keyset walk must see prior sends + 105 new, got " + keysetWalk.total)
  assert.equal(keysetWalk.unique, keysetWalk.total, "Keyset pages must not duplicate rows")
  assert.ok(keysetWalk.hasOlcek99 && keysetWalk.hasOlcek0, "Keyset walk must span first..last scale sends")

  // 7. Archive vehicle -> check read-only detail + audit/outbox rows in PG16
  if (await browser.eval("!document.getElementById('company-vehicle-detail-card').hidden")) {
    await browser.click("#company-vehicle-detail-close")
  }
  await browser.eval(`(() => {
    window.confirm = () => true;
    const row = Array.from(document.querySelectorAll('#company-vehicles-list li')).find(li => li.textContent.includes('34 DA 2026'));
    Array.from(row.querySelectorAll('button')).find(b => b.textContent === 'Arşivle').click();
  })()`)
  await browser.wait("!document.getElementById('company-vehicles-list').textContent.includes('34 DA 2026')")
  await browser.eval(`(() => {
    const cb = document.getElementById('company-vehicles-show-archived');
    cb.checked = true;
    cb.onchange();
  })()`)
  await browser.wait("document.getElementById('company-vehicles-list').textContent.includes('34 DA 2026') && document.getElementById('company-vehicles-list').textContent.includes('[Arşivli]')")

  // Reopen archived vehicle detail card and verify read-only UI + HTTP mutation rejection
  await browser.eval(`(() => {
    const row = Array.from(document.querySelectorAll('#company-vehicles-list li')).find(li => li.textContent.includes('34 DA 2026'));
    Array.from(row.querySelectorAll('button')).find(b => b.textContent === 'Detay').click();
  })()`)
  await browser.wait(
    "!document.getElementById('company-vehicle-detail-card').hidden && " +
    "document.getElementById('company-vehicle-detail-fields').textContent.includes('Arşivli (Salt Okunur)') && " +
    "!document.getElementById('company-vehicle-contacts-status').textContent.includes('yükleniyor') && " +
    "!document.getElementById('company-vehicle-quotes-status').textContent.includes('yükleniyor')"
  )
  const archivedRo = await browser.eval(`(async () => {
    const linkHidden = document.getElementById('company-vehicle-contact-link-form').hidden;
    const quoteHidden = document.getElementById('company-vehicle-quote-create-form').hidden;
    const editHidden = document.getElementById('company-vehicle-detail-edit').hidden;
    const deleteHidden = document.getElementById('company-vehicle-detail-delete').hidden;
    const orderAssignHidden = document.getElementById('company-vehicle-order-assign-form').hidden;
    const s = await (await fetch('/personal/session')).json();
    const patchRes = await fetch('/organization/vehicles?organization=' + encodeURIComponent(${JSON.stringify(organizationId)}) + '&vehicle_id=' + encodeURIComponent(${JSON.stringify(vehicleId)}), {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': s.csrf_token },
      body: JSON.stringify({ label: 'MutateArchived' })
    });
    return { linkHidden, quoteHidden, editHidden, deleteHidden, orderAssignHidden, patchStatus: patchRes.status };
  })()`)
  assert.equal(archivedRo.linkHidden, true, "Archived vehicle detail must hide contact link form")
  assert.equal(archivedRo.quoteHidden, true, "Archived vehicle detail must hide quote create form")
  assert.equal(archivedRo.editHidden, true, "Archived vehicle detail must hide edit button")
  assert.equal(archivedRo.deleteHidden, true, "Archived vehicle detail must hide delete/archive button")
  assert.equal(archivedRo.orderAssignHidden, true, "Archived vehicle detail must hide order assign form")
  assert.equal(archivedRo.patchStatus, 404, "PATCH on archived vehicle with valid vehicle_id query must return 404 VEHICLE_NOT_FOUND")

  const auditVeh = Number((await q("SELECT count(*)::int n FROM da_vehicle_audit_outbox o JOIN da_vehicle_audit_event e ON e.id = o.source_audit_event_id WHERE e.organization_id=$1 AND e.target_id=$2", [organizationId, vehicleId]))[0].n)
  const auditQuote = Number((await q("SELECT count(*)::int n FROM da_quote_audit_outbox o JOIN da_quote_audit_event e ON e.id = o.source_audit_event_id WHERE e.organization_id=$1 AND e.target_id=$2", [organizationId, quoteId]))[0].n)
  assert.ok(auditVeh >= 4, "Vehicle audit outbox must record create, link/unlink, edit, and archive for exact vehicleId")
  assert.ok(auditQuote >= 6, "Quote audit outbox must record create, approve, send, v2 edit, re-approve, send, and exports for exact quoteId")

  process.stdout.write("\nPASS B22 Chrome+HTTP+PG16 E2E: full Vehicle, Rehber-Vehicle, multi-item Manual Quote lifecycle, PDF/JPG export, archived read-only & negative paths verified\n")
}
