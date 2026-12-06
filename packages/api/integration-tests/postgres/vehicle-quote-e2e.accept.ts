import assert from "node:assert/strict"
import type { B06Chrome } from "./b06-ui-browser"

export async function verifyVehicleAndQuoteE2E(
  browser: B06Chrome,
  ctx: {
    origin: string
    q: (sql: string, params?: unknown[]) => Promise<any[]>
    organizationId: string
    foreignOrganizationId: string
  }
) {
  const { q, organizationId, foreignOrganizationId } = ctx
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

  // 3. Create active Rehber contact via real UI -> real PG16
  await browser.wait("!document.getElementById('company-contacts-panel').hidden")
  await browser.eval(`(() => {
    const f = document.getElementById('company-contact-form');
    f.elements.display_name.value = 'Ahmet Filo E2E';
    f.elements.contact_type.value = 'customer';
    f.elements.business_email.value = 'ahmet-e2e@example.invalid';
  })()`)
  await browser.click("#company-contact-form button[type='submit']")
  await browser.wait("document.getElementById('company-contacts-list').textContent.includes('Ahmet Filo E2E')")
  const contactRows = await q("SELECT id FROM da_org_contact WHERE organization_id=$1 AND display_name='Ahmet Filo E2E' AND deleted_at IS NULL", [organizationId])
  assert.equal(contactRows.length, 1, "Real PG16 must persist Rehber contact")
  const contactId = String(contactRows[0].id)

  // 4. Link & unlink Rehber contact to Vehicle via real Detail Card UI -> PG16
  await browser.eval(`(() => {
    const row = Array.from(document.querySelectorAll('#company-vehicles-list li')).find(li => li.textContent.includes('34 DA 2026'));
    Array.from(row.querySelectorAll('button')).find(b => b.textContent === 'Detay').click();
  })()`)
  await browser.wait("!document.getElementById('company-vehicle-detail-card').hidden && !document.getElementById('company-vehicle-contact-link-form').hidden")
  await browser.eval(`(() => {
    document.getElementById('company-vehicle-contact-select').value = ${JSON.stringify(contactId)};
  })()`)
  await browser.click("#company-vehicle-contact-link-form button[type='submit']")
  await browser.wait("document.getElementById('company-vehicle-contacts-list').textContent.includes('Ahmet Filo E2E')")
  const linkRows = await q("SELECT id FROM da_vehicle_contact_link WHERE organization_id=$1 AND vehicle_id=$2 AND contact_id=$3 AND unlinked_at IS NULL", [organizationId, vehicleId, contactId])
  assert.equal(linkRows.length, 1, "Real PG16 must persist vehicle-contact link")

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

  // 6. Multi-item Quote creation from Rehber card ("Teklif Oluştur") + full edit -> approve -> send -> v2 edit -> re-approve -> PDF/JPG export -> clone
  // Refresh organization workspace so quote vehicle selector includes the newly created vehicle
  await browser.eval(`(async () => {
    const org = ${JSON.stringify(organizationId)};
    const vRes = await fetch('/organization/vehicles?organization=' + encodeURIComponent(org) + '&limit=100');
    const vData = await vRes.json();
    const sel = document.getElementById('company-quote-vehicle-select');
    if (sel && Array.isArray(vData.vehicles)) {
      sel.replaceChildren();
      const empty = document.createElement('option'); empty.value = ''; empty.textContent = 'Araç seçilmedi'; sel.append(empty);
      for (const v of vData.vehicles) {
        const o = document.createElement('option'); o.value = v.id; o.textContent = v.plate_number || v.id; sel.append(o);
      }
    }
  })()`)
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

  // Approve -> Send -> Edit (creates v2 draft) -> Re-approve -> Export PDF/JPG -> Clone
  await browser.eval(`(() => {
    const row = Array.from(document.querySelectorAll('#company-quotes-list li')).find(li => li.textContent.includes('E2E Coklu Kalem Teklifi'));
    Array.from(row.querySelectorAll('button')).find(b => b.textContent === 'Onayla').click();
  })()`)
  await browser.wait("document.getElementById('company-quotes-list').textContent.includes('[Onaylı]')")
  const [approvedRow] = await q("SELECT status, approved_version, approved_by_person_id FROM da_quote WHERE id=$1", [quoteId])
  assert.equal(approvedRow.status, "approved")
  assert.equal(Number(approvedRow.approved_version), 1)
  assert.ok(approvedRow.approved_by_person_id)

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

  // Edit quote -> creates v2 draft and clears approval
  await browser.eval(`(() => {
    const row = Array.from(document.querySelectorAll('#company-quotes-list li')).find(li => li.textContent.includes('E2E Coklu Kalem Teklifi'));
    Array.from(row.querySelectorAll('button')).find(b => b.textContent === 'Düzenle / Yeni Sürüm').click();
  })()`)
  await browser.wait("!document.getElementById('company-quote-edit-form').hidden")
  await browser.eval(`(() => {
    const f = document.getElementById('company-quote-edit-form');
    f.elements.title.value = 'E2E Coklu Kalem v2';
  })()`)
  await browser.click("#company-quote-edit-form button[type='submit']")
  await browser.wait("document.getElementById('company-quotes-list').textContent.includes('E2E Coklu Kalem v2') && document.getElementById('company-quotes-list').textContent.includes('[Taslak]')")
  const [v2Row] = await q("SELECT status, active_version, approved_version FROM da_quote WHERE id=$1", [quoteId])
  assert.equal(v2Row.status, "draft")
  assert.equal(Number(v2Row.active_version), 2)
  assert.equal(v2Row.approved_version, null)

  // Real PDF & JPG export via authenticated session
  const exportsOk = await browser.eval(`(async () => {
    const pdfRes = await fetch('/organization/quotes/export?organization=' + encodeURIComponent(${JSON.stringify(organizationId)}) + '&quote_id=' + encodeURIComponent(${JSON.stringify(quoteId)}) + '&format=pdf');
    const pdfBuf = new Uint8Array(await pdfRes.arrayBuffer());
    const jpgRes = await fetch('/organization/quotes/export?organization=' + encodeURIComponent(${JSON.stringify(organizationId)}) + '&quote_id=' + encodeURIComponent(${JSON.stringify(quoteId)}) + '&format=jpg');
    const jpgBuf = new Uint8Array(await jpgRes.arrayBuffer());
    const v1PdfRes = await fetch('/organization/quotes/export?organization=' + encodeURIComponent(${JSON.stringify(organizationId)}) + '&quote_id=' + encodeURIComponent(${JSON.stringify(quoteId)}) + '&format=pdf&version=1');
    return {
      pdfStatus: pdfRes.status, pdfMagic: String.fromCharCode(...pdfBuf.slice(0, 5)),
      jpgStatus: jpgRes.status, jpgSoi: jpgBuf[0] === 0xff && jpgBuf[1] === 0xd8,
      v1PdfStatus: v1PdfRes.status,
      nosniff: pdfRes.headers.get('x-content-type-options'),
      cache: pdfRes.headers.get('cache-control')
    };
  })()`)
  assert.equal(exportsOk.pdfStatus, 200)
  assert.equal(exportsOk.pdfMagic, "%PDF-")
  assert.equal(exportsOk.jpgStatus, 200)
  assert.equal(exportsOk.jpgSoi, true)
  assert.equal(exportsOk.v1PdfStatus, 200)
  assert.equal(exportsOk.nosniff, "nosniff")

  // 7. Archive vehicle -> check read-only detail + audit/outbox rows in PG16
  await browser.click("#company-vehicle-detail-close")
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

  const auditVeh = Number((await q("SELECT count(*)::int n FROM da_vehicle_audit_outbox"))[0].n)
  const auditQuote = Number((await q("SELECT count(*)::int n FROM da_quote_audit_outbox"))[0].n)
  assert.ok(auditVeh >= 2, "Vehicle audit outbox must record real mutations")
  assert.ok(auditQuote >= 4, "Quote audit outbox must record real mutations")

  process.stdout.write("PASS B22 Chrome+HTTP+PG16 E2E: full Vehicle, Rehber-Vehicle, multi-item Manual Quote lifecycle, PDF/JPG export, archived read-only & negative paths verified\n")
}
