import assert from "node:assert/strict"

export interface AdminRoleGuardSuiteInput {
  browser: any
  q: (sql: string, args?: unknown[]) => Promise<any[]>
  organizations: any[]
  alphaMember: { id: string }
}

export async function runAdminRoleGuardSuite(
  input: AdminRoleGuardSuiteInput,
): Promise<void> {
  const { browser, q, organizations, alphaMember } = input

  // The Organization Owner may explicitly grant AND revoke products.edit
  // for an active member; platform staff status is not sufficient.
  await browser.send("Page.bringToFront")
  await browser.wait("document.visibilityState==='visible'")
  await browser.select(organizations[0].name, "owner")
  // A matching role is not a sufficient signal if the previous selected
  // Organization also had an Owner role. Wait for exact Organization scope
  // and freshly loaded Store/member options before the real Chrome click.
  await browser.wait(
    `location.pathname==='/organization/'+(JSON.parse(document.getElementById('detail').textContent||'{}').slug||${JSON.stringify(organizations[0].id)}) && JSON.parse(document.getElementById('detail').textContent||'{}').id===${JSON.stringify(organizations[0].id)}`,
  )
  const adminMemberBefore = await q(
    `select role,status,protected_owner from da_organization_membership where id=$1`,
    [alphaMember.id],
  )
  const adminAuditBefore = await q(
    `select id from da_audit_event where organization_id=$1 order by id`,
    [organizations[0].id],
  )
  const attemptedAdmin = await browser.eval(`(async()=>{
      const session=await(await fetch('/personal/session')).json()
      const response=await fetch('/organization/memberships',{method:'POST',
        headers:{'content-type':'application/json','x-csrf-token':session.csrf_token},
        body:JSON.stringify({action:'role',organization_id:${JSON.stringify(organizations[0].id)},
          membership_id:${JSON.stringify(alphaMember.id)},role:'admin'})})
      return response.status
    })()`)
  assert.equal(
    attemptedAdmin,
    400,
    "Owner cannot assign retired Organization Admin",
  )
  assert.deepEqual(
    await q(
      `select role,status,protected_owner from da_organization_membership where id=$1`,
      [alphaMember.id],
    ),
    adminMemberBefore,
  )
  assert.deepEqual(
    await q(
      `select id from da_audit_event where organization_id=$1 order by id`,
      [organizations[0].id],
    ),
    adminAuditBefore,
  )
  // A second ingress must not recreate company Admin via a pending invite.
  const formerInvites = await q(
    `select id,role,status from da_organization_invitation
      where organization_id=$1 order by id`,
    [organizations[0].id],
  )
  const formerInviteAudits = await q(
    `select id from da_audit_event where
      organization_id=$1 and resource='invitation' order by id`,
    [organizations[0].id],
  )
  const forbiddenInvite = await browser.eval(`(async()=>{
      const session=await(await fetch('/personal/session')).json()
      const response=await fetch('/organization/invitations',{method:'POST',
        headers:{'content-type':'application/json','x-csrf-token':session.csrf_token},
        body:JSON.stringify({action:'create',organization_id:${JSON.stringify(organizations[0].id)},
          email:'retired-admin-invite@example.invalid',role:'admin'})})
      return response.status
    })()`)
  assert.equal(
    forbiddenInvite,
    400,
    "Owner cannot invite a retired Organization Admin",
  )
  assert.deepEqual(
    await q(
      `select id,role,status from da_organization_invitation
      where organization_id=$1 order by id`,
      [organizations[0].id],
    ),
    formerInvites,
  )
  assert.deepEqual(
    await q(
      `select id from da_audit_event where
      organization_id=$1 and resource='invitation' order by id`,
      [organizations[0].id],
    ),
    formerInviteAudits,
  )
}
