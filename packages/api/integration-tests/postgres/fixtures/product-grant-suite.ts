import assert from "node:assert/strict"

export interface ProductGrantSuiteInput {
  browser: any
  reviewer: any
  q: (sql: string, args?: unknown[]) => Promise<any[]>
  until: <T>(
    check: () => Promise<false | T | null | undefined>,
    timeoutMs?: number,
    desc?: string,
  ) => Promise<T>
  organizations: any[]
  memberships: any[]
  A: { person: string }
  B: { person: string }
  alphaMember: { id: string }
  ownerStoreId: string
}

export async function runProductGrantSuite(
  input: ProductGrantSuiteInput,
): Promise<{
  sameRequest: {
    action: "grant"
    organization_id: string
    seller_id: string
    membership_id: string
  }
}> {
  const {
    browser,
    reviewer,
    q,
    until,
    organizations,
    memberships,
    A,
    B,
    alphaMember,
    ownerStoreId,
  } = input

  await browser.wait(
    `!document.getElementById('product-grants-panel').hidden && Array.from(document.querySelector('#product-grants-form select[name=seller_id]').options).some(o=>o.value===${JSON.stringify(ownerStoreId)}) && Array.from(document.querySelector('#product-grants-form select[name=membership_id]').options).some(o=>o.value===${JSON.stringify(alphaMember.id)}) && !document.querySelector('#product-grants-form button[value=grant]').disabled`,
  )
  const editableMembers = await browser.eval(
    "Array.from(document.querySelector('#product-grants-form select[name=membership_id]').options).map(o=>o.value)",
  )
  assert.deepEqual(
    editableMembers,
    [alphaMember.id],
    "Protected Owner and legacy Admin cannot be edited through an ordinary personal-grant selector",
  )
  const protectedGrantBefore = await q(
    `select id,revoked_at from da_store_product_permission
      where person_id=$1 and organization_id=$2 and seller_id=$3 order by id`,
    [A.person, organizations[0].id, ownerStoreId],
  )
  const auditBefore = await q(
    `select id from da_audit_event where organization_id=$1
      and resource='store-product-permission' and target_id=$2 order by id`,
    [organizations[0].id, ownerStoreId],
  )
  for (const action of ["grant", "revoke"]) {
    const denied = await browser.eval(`(async()=>{
        const session=await(await fetch('/personal/session')).json()
        const r=await fetch('/organization/store-product-permissions',{
          method:'POST',headers:{'content-type':'application/json','x-csrf-token':session.csrf_token},
          body:JSON.stringify(${JSON.stringify({
            action,
            organization_id: organizations[0].id,
            seller_id: ownerStoreId,
            membership_id: memberships[0].id,
          })})
        })
        return r.status
      })()`)
    assert.equal(
      denied,
      403,
      "Protected Owner's fixed permission group denies normal personal " +
        action,
    )
  }
  assert.deepEqual(
    await q(
      `select id,revoked_at from da_store_product_permission
      where person_id=$1 and organization_id=$2 and seller_id=$3 order by id`,
      [A.person, organizations[0].id, ownerStoreId],
    ),
    protectedGrantBefore,
  )
  assert.deepEqual(
    await q(
      `select id from da_audit_event where organization_id=$1
      and resource='store-product-permission' and target_id=$2 order by id`,
      [organizations[0].id, ownerStoreId],
    ),
    auditBefore,
    "Rejected Owner grant/revoke has no audit or permission side effects",
  )
  assert.equal(
    await browser.eval(
      "document.getElementById('product-grants-effective').textContent.includes('Yetkisiz')",
    ),
    true,
  )
  await browser.eval(`(()=>{
      const f=document.getElementById('product-grants-form');
      f.elements.namedItem('seller_id').value=${JSON.stringify(ownerStoreId)};
      f.elements.namedItem('membership_id').value=${JSON.stringify(alphaMember.id)};
    })()`)
  const priorProductGrantPosts = browser.http.filter(
    (x: any) =>
      x.path === "/organization/store-product-permissions" &&
      x.method === "POST",
  ).length
  await browser.click('#product-grants-form button[value="grant"]')
  await until(
    async () =>
      browser.http.filter(
        (x: any) =>
          x.path === "/organization/store-product-permissions" &&
          x.method === "POST",
      ).length > priorProductGrantPosts,
    19000,
    "B22 Chrome Owner products.edit POST reaches first-party HTTP",
  )
  const productGrantPosts = browser.http.filter(
    (x: any) =>
      x.path === "/organization/store-product-permissions" &&
      x.method === "POST",
  )
  assert.equal(
    productGrantPosts[productGrantPosts.length - 1].status,
    200,
    "Actual Chrome Owner products.edit POST must be accepted",
  )
  await until(
    async () => {
      const rows = await q(
        `select g.id from da_store_product_permission g
        where g.person_id=$1 and g.organization_id=$2 and g.seller_id=$3
          and g.permission='products.edit' and g.revoked_at is null`,
        [B.person, organizations[0].id, ownerStoreId],
      )
      return rows.length === 1
    },
    19000,
    "B22 Chrome Owner actual products.edit permission",
  )
  await browser.wait(
    "document.getElementById('product-grants-effective').textContent.includes('Yetkili')",
  )
  const [issued] = await q(
    `select g.id,g.source_audit_event_id from da_store_product_permission g
      where g.person_id=$1 and g.organization_id=$2 and g.seller_id=$3
        and g.revoked_at is null`,
    [B.person, organizations[0].id, ownerStoreId],
  )
  const auditGrant = await q(
    `select e.action,e.actor_person_id,e.organization_id,e.target_id,x.id outbox_id
      from da_audit_event e join da_audit_outbox x on x.source_audit_event_id=e.id
      where e.id=$1 and e.new_values->>'grant_id'=$2`,
    [issued.source_audit_event_id, issued.id],
  )
  assert.equal(auditGrant.length, 1)
  assert.equal(
    auditGrant[0].action,
    "organization.store_product_permission_granted",
  )
  assert.equal(auditGrant[0].actor_person_id, A.person)
  assert.equal(auditGrant[0].organization_id, organizations[0].id)
  assert.equal(auditGrant[0].target_id, ownerStoreId)
  // Repeating the exact grant cannot create a second event or grant.
  const sameRequest = {
    action: "grant" as const,
    organization_id: organizations[0].id,
    seller_id: ownerStoreId,
    membership_id: alphaMember.id,
  }
  const replayGrant = await browser.eval(`(async()=>{
      const s=await(await fetch('/personal/session')).json();
      const response=await fetch('/organization/store-product-permissions',{
        method:'POST',headers:{'content-type':'application/json','x-csrf-token':s.csrf_token},
        body:JSON.stringify(${JSON.stringify(sameRequest)})
      });return {status:response.status,body:await response.json()}
    })()`)
  assert.equal(replayGrant.status, 200)
  assert.equal(replayGrant.body.grant_id, issued.id)
  assert.equal(
    (
      await q(
        `select count(*)::int n from da_store_product_permission
      where person_id=$1 and organization_id=$2 and seller_id=$3`,
        [B.person, organizations[0].id, ownerStoreId],
      )
    )[0].n,
    1,
  )
  // A Person who is only a MEMBER of Alpha cannot grant products.edit,
  // even if that Person has an unrelated Beta Owner and platform staff role.
  await reviewer.send("Page.bringToFront")
  await reviewer.wait("document.visibilityState==='visible'")
  const forbiddenGrant = await reviewer.eval(`(async()=>{
      const s=await(await fetch('/personal/session')).json();
      const response=await fetch('/organization/store-product-permissions',{
        method:'POST',headers:{'content-type':'application/json','x-csrf-token':s.csrf_token},
        body:JSON.stringify(${JSON.stringify(sameRequest)})
      });return response.status
    })()`)
  assert.equal(
    forbiddenGrant,
    403,
    "Other Organization Owner / platform staff cannot grant Alpha",
  )
  await browser.send("Page.bringToFront")
  await browser.wait("document.visibilityState==='visible'")
  await browser.wait("!document.getElementById('product-grants-panel').hidden")
  await browser.eval(`(()=>{
      const f=document.getElementById('product-grants-form');
      f.elements.namedItem('seller_id').value=${JSON.stringify(ownerStoreId)};
      f.elements.namedItem('membership_id').value=${JSON.stringify(alphaMember.id)};
    })()`)
  await browser.click('#product-grants-form button[value="revoke"]')
  await until(
    async () => {
      const rows = await q(
        `select revoked_at from da_store_product_permission where id=$1`,
        [issued.id],
      )
      return rows.length === 1 && !!rows[0].revoked_at
    },
    19000,
    "B22 Chrome Owner actual products.edit revocation",
  )
  await browser.wait(
    "document.getElementById('product-grants-effective').textContent.includes('Yetkisiz')",
  )
  const revokeAudit = await q(
    `select count(*)::int n from da_audit_event e
      join da_audit_outbox x on x.source_audit_event_id=e.id
      where e.action='organization.store_product_permission_revoked'
        and e.actor_person_id=$1 and e.organization_id=$2 and e.target_id=$3`,
    [A.person, organizations[0].id, ownerStoreId],
  )
  assert.equal(revokeAudit[0].n, 1, "Revocation requires canonical outbox")
  return { sameRequest }
}
