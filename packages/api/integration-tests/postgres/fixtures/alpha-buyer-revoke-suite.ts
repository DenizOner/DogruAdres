import assert from "node:assert/strict"

export interface AlphaBuyerRevokeSuiteInput {
  browser: any
  reviewer: any
  q: (sql: string, args?: unknown[]) => Promise<any[]>
  until: <T>(
    check: () => Promise<false | T | null | undefined>,
    timeoutMs?: number,
    desc?: string,
  ) => Promise<T>
  organizations: any[]
  A: { person: string }
  B: { person: string }
  alphaMember: { id: string }
  buyerGrant: { id: string }
  foundation: any
  customerCart: { id: string }
  nativeCustomer: { id: string }
  cartStoreIds: string[]
  readNativeCart: (url: string) => Promise<{ status: number }>
  buyerCart: (orgId: string, cartId: string) => string
  claimCart: (orgId: string, cartId: string) => Promise<{ status: number }>
  customerContext: (orgId: string) => string
}

export async function runAlphaBuyerRevokeSuite(
  input: AlphaBuyerRevokeSuiteInput,
): Promise<void> {
  const {
    browser,
    reviewer,
    q,
    until,
    organizations,
    A,
    B,
    alphaMember,
    buyerGrant,
    foundation,
    customerCart,
    nativeCustomer,
    cartStoreIds,
    readNativeCart,
    buyerCart,
    claimCart,
    customerContext,
  } = input

  // Continue the Alpha Buyer/permission tests from the real Owner workspace.
  await browser.send("Page.bringToFront")
  await browser.wait("document.visibilityState==='visible'")
  await browser.select(organizations[0].name, "owner")
  await browser.wait("!document.getElementById('buyer-grants-panel').hidden")

  const forgedBuyer = await reviewer.eval(`(async()=>{
      const r=await fetch('/organization/buyer-context?organization_id=${encodeURIComponent(organizations[0].id)}&actor_id=cus_forged')
      return r.status
    })()`)
  assert.equal(forgedBuyer, 400, "Forged Customer context rejected")
  // Actual browser selection, not only an HTTP request: B's newly-active
  // Alpha membership is refreshed before selecting that Organization.
  await reviewer.send("Page.bringToFront")
  await reviewer.wait("document.visibilityState==='visible'")
  await reviewer.eval("window.__b22ReloadMarker=true")
  await reviewer.send("Page.reload", { ignoreCache: true })
  await reviewer.wait(
    "window.__b22ReloadMarker!==true && document.getElementById('workspace').hidden===false && document.readyState==='complete' && document.getElementById('status').textContent === 'Oturum açık' && ![...document.querySelectorAll('[id$=\"-status\"]')].some(n => (n.textContent || '').toLowerCase().includes('yükleniyor'))",
  )
  await reviewer.select(organizations[0].name, "member")
  await reviewer.wait("!document.getElementById('buyer-context-panel').hidden")
  assert.equal(
    await reviewer.eval(
      `document.getElementById('buyer-context-status').textContent.includes('Sepet ve ödeme henüz kullanıma açık değil')`,
    ),
    true,
  )

  await browser.send("Page.bringToFront")
  await browser.wait("document.visibilityState==='visible'")
  await browser.wait("!document.getElementById('buyer-grants-panel').hidden")
  await q(
    "update da_browser_session set last_strong_auth_at=clock_timestamp(), last_activity_at=clock_timestamp() where status='active'",
  )
  await browser.eval(
    `document.querySelector('#buyer-grants-form select[name=membership_id]').value=${JSON.stringify(alphaMember.id)}`,
  )
  await browser.click('#buyer-grants-form button[value="revoke"]')
  await until(
    async () => {
      const rows = await q(
        `select revoked_at from da_organization_buyer_permission
        where id=$1`,
        [buyerGrant.id],
      )
      return rows.length === 1 && !!rows[0].revoked_at
    },
    19000,
    "B22 Chrome Owner revokes explicit buyer.purchase",
  )
  const buyerRevoked = await q(
    `select count(*)::int n from da_audit_event e
      join da_audit_outbox x on x.source_audit_event_id=e.id
      where e.action='organization.buyer_permission_revoked'
        and e.actor_person_id=$1 and e.organization_id=$2
        and e.target_id=$3 and e.previous_values->>'grant_id'=$4`,
    [A.person, organizations[0].id, B.person, buyerGrant.id],
  )
  assert.equal(buyerRevoked[0].n, 1, "Revocation must emit canonical outbox")
  assert.equal(
    await foundation.authorizeBuyerCheckout(
      customerCart.id,
      nativeCustomer.id,
      cartStoreIds,
    ),
    false,
    "A buyer.purchase revocation committed before L must deny checkout",
  )
  await reviewer.send("Page.bringToFront")
  await reviewer.wait("document.visibilityState==='visible'")
  const deniedAfterRevoke = await reviewer.eval(`(async()=>{
      const r=await fetch('/organization/buyer-context?organization_id=${encodeURIComponent(organizations[0].id)}')
      return r.status
    })()`)
  assert.equal(deniedAfterRevoke, 403, "Server rechecks revoked buyer.purchase")
  assert.equal(
    (await readNativeCart(buyerCart(organizations[0].id, customerCart.id)))
      .status,
    403,
    "Revoked buyer.purchase cannot read even its own native Cart",
  )
  assert.equal(
    (await claimCart(organizations[0].id, customerCart.id)).status,
    403,
    "Revoked buyer.purchase must not renew an earlier immutable Cart attribution",
  )

  assert.equal(
    await reviewer.eval(`(async()=>{
      const r=await fetch(${JSON.stringify(customerContext(organizations[0].id))})
      return r.status
    })()`),
    403,
    "Revoked buyer.purchase denies even a valid native Customer",
  )

  await reviewer.click("#buyer-context-refresh")
  await reviewer.wait(
    "document.getElementById('buyer-context-panel').hidden===true",
  )
  await browser.send("Page.bringToFront")
  await browser.wait("document.visibilityState==='visible'")

  assert.equal(
    (
      await q(
        `select count(*)::int n from da_organization_buyer_permission
      where person_id=$1 and organization_id=$2 and revoked_at is null`,
        [B.person, organizations[0].id],
      )
    )[0].n,
    0,
  )
}
