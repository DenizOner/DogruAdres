import assert from "node:assert/strict"

export interface LegacyAdminGrantSuiteInput {
  browser: any
  q: (sql: string, args?: unknown[]) => Promise<any[]>
  until: <T>(
    check: () => Promise<false | T | null | undefined>,
    timeoutMs?: number,
    desc?: string,
  ) => Promise<T>
  alphaMember: { id: string }
  sameRequest: {
    action: "grant"
    organization_id: string
    seller_id: string
    membership_id: string
  }
}

export async function runLegacyAdminGrantSuite(
  input: LegacyAdminGrantSuiteInput,
): Promise<void> {
  const { browser, q, until, alphaMember, sameRequest } = input

  // A legacy Admin may retain a product grant even though new Admin grants
  // are forbidden. Use the Owner's actual browser to revoke that one grant.
  const legacyRegrant = await browser.eval(
    "(async()=>{" +
      "const s=await(await fetch('/personal/session')).json();" +
      "const r=await fetch('/organization/store-product-permissions',{method:'POST'," +
      "headers:{'content-type':'application/json','x-csrf-token':s.csrf_token}," +
      "body:JSON.stringify(" +
      JSON.stringify(sameRequest) +
      ")});" +
      "return {status:r.status,body:await r.json()}})()",
  )
  assert.equal(legacyRegrant.status, 200)
  assert.equal(legacyRegrant.body.status, "active")
  const legacyGrantId = legacyRegrant.body.grant_id
  await q(
    "update da_organization_membership set role='admin',protected_owner=false,updated_at=clock_timestamp() where id=$1",
    [alphaMember.id],
  )
  try {
    await browser.click("#memberships-refresh")
    await browser.wait(
      "Array.from(document.querySelectorAll('#product-grants-list button')).some(b=>b.textContent==='Eski Admin ürün iznini iptal et')",
    )
    const ordinaryOptions = await browser.eval(
      "Array.from(document.querySelector('#product-grants-form select[name=membership_id]').options).map(o=>o.value)",
    )
    assert.equal(
      ordinaryOptions.includes(alphaMember.id),
      false,
      "Legacy Admin must not become eligible for a new personal product grant",
    )
    await browser.eval(
      "Array.from(document.querySelectorAll('#product-grants-list button')).find(b=>b.textContent==='Eski Admin ürün iznini iptal et').click()",
    )
    await until(
      async () =>
        (
          await q(
            "select revoked_at from da_store_product_permission where id=$1",
            [legacyGrantId],
          )
        )[0]?.revoked_at != null,
      19000,
      "Owner must revoke the historical Admin grant through real Chrome",
    )
    await browser.wait(
      "document.getElementById('product-grants-status').textContent.includes('Eski Admin ürün izni iptal edildi')",
    )
    assert.deepEqual(
      await q(
        "select role,status,protected_owner from da_organization_membership where id=$1",
        [alphaMember.id],
      ),
      [{ role: "admin", status: "active", protected_owner: false }],
    )
  } finally {
    await q(
      "update da_organization_membership set role='member',protected_owner=false,updated_at=clock_timestamp() where id=$1",
      [alphaMember.id],
    )
    // This real private UI intentionally stops refreshing while backgrounded.
    // The preceding independent Staff/Buyer browser can own the foreground;
    // restore this Owner's actual visible Chrome tab, then demand the live
    // membership picker. Never force hidden DOM open or bypass server auth.
    await browser.send("Page.bringToFront")
    await browser.wait(
      "document.visibilityState==='visible'&&" +
        "!document.getElementById('workspace').hidden&&" +
        "document.querySelector('#memberships-refresh')?.getClientRects().length>0",
    )
    await browser.click("#memberships-refresh")
    await browser.wait(
      "Array.from(document.querySelector('#product-grants-form select[name=membership_id]').options).some(o=>o.value===" +
        JSON.stringify(alphaMember.id) +
        ")",
    )
  }
}
