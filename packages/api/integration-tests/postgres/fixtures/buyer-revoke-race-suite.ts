import assert from "node:assert/strict"
import { Client } from "@medusajs/framework/pg"

export interface BuyerRevokeRaceSuiteInput {
  u: URL
  reviewer: any
  browser: any
  q: (sql: string, args?: unknown[]) => Promise<any[]>
  until: <T>(
    check: () => Promise<false | T | null | undefined>,
    timeoutMs?: number,
    desc?: string,
  ) => Promise<T>
  organizations: any[]
  B: { person: string }
  betaPermission: (action: "revoke") => Promise<any>
  foundation: any
  hookProbeCart: any
  hookProbeOffer: any
  nativeCustomer: any
  gammaSellerId: string
  sellerGamma: any
  readNativeCart: (url: string) => Promise<any>
  betaScopeUrl: string
  claimCart: (organizationId: string, cartId: string) => Promise<any>
  customerCart: any
  betaSellerBlock: (
    action: "block" | "unblock",
    organizationId: string,
    sellerId: string,
  ) => Promise<any>
  completeCartWithSplitOrdersWorkflow: any
  container: any
  query: any
}

export async function runBuyerRevokeRaceSuite(
  input: BuyerRevokeRaceSuiteInput,
): Promise<void> {
  const {
    u,
    reviewer,
    browser,
    q,
    until,
    organizations,
    B,
    betaPermission,
    foundation,
    hookProbeCart,
    hookProbeOffer,
    nativeCustomer,
    gammaSellerId,
    sellerGamma,
    readNativeCart,
    betaScopeUrl,
    claimCart,
    customerCart,
    betaSellerBlock,
    completeCartWithSplitOrdersWorkflow,
    container,
    query,
  } = input

  // Deterministic L/commit race using the production buyer-permission
  // advisory lock and the real Chrome Owner mutation. No successful Cart
  // completion, OrderGroup or payment is exercised in this test.
  await reviewer.send("Page.bringToFront")
  await reviewer.wait("document.visibilityState==='visible'")
  await q(
    "update da_browser_session set last_strong_auth_at=clock_timestamp(), last_activity_at=clock_timestamp() where status='active'",
  )
  const buyerRevokeBarrier = new Client({ connectionString: u.toString() })
  await buyerRevokeBarrier.connect()
  let pendingBuyerRevoke: Promise<{ status: number; error?: string }> | undefined
  try {
    await buyerRevokeBarrier.query("BEGIN")
    const barrierPid = (
      await buyerRevokeBarrier.query("select pg_backend_pid()::int as pid")
    ).rows[0].pid as number
    await buyerRevokeBarrier.query(
      "select pg_advisory_xact_lock(hashtext('b22-buyer-purchase'),hashtext($1))",
      [organizations[1].id + ":" + B.person],
    )
    pendingBuyerRevoke = betaPermission("revoke").then(
      (response: any) => ({ status: response.status as number }),
      (error: unknown) => ({ status: 0, error: String(error) }),
    )
    // Prove that the actual browser-driven mutation is already waiting on
    // this exact lock; merely starting a Promise would not prove overlap.
    await until(
      async () => {
        const waiting = await q(
          `select count(*)::int n from pg_locks held
          join pg_locks waiting
            on waiting.locktype='advisory'
           and waiting.database=held.database
           and waiting.classid=held.classid
           and waiting.objid=held.objid
           and waiting.objsubid=held.objsubid
           and waiting.pid<>held.pid
           and waiting.granted=false
          where held.pid=$1 and held.locktype='advisory'
            and held.granted=true`,
          [barrierPid],
        )
        return waiting[0].n === 1
      },
      30000,
      "B22 real Chrome Owner revoke waits on existing grant lock",
    )
    assert.equal(
      await foundation.authorizeBuyerCheckout(
        hookProbeCart.id,
        nativeCustomer.id,
        [gammaSellerId],
      ),
      true,
      "L before the concurrent Owner revoke commits must see the prior grant",
    )
  } finally {
    try {
      await buyerRevokeBarrier.query("ROLLBACK")
    } finally {
      await buyerRevokeBarrier.end()
    }
  }
  assert.ok(pendingBuyerRevoke, "Expected a real in-flight browser revocation")
  assert.equal((await pendingBuyerRevoke).status, 200)
  assert.equal(
    await foundation.authorizeBuyerCheckout(
      hookProbeCart.id,
      nativeCustomer.id,
      [gammaSellerId],
    ),
    true,
    "An independent Beta protected Owner retains authority after self-grant revoke",
  )
  assert.equal(
    (await readNativeCart(betaScopeUrl)).status,
    200,
    "Protected Beta Owner's own Cart stays readable after self-grant revocation",
  )
  assert.equal(
    (await claimCart(organizations[1].id, customerCart.id)).status,
    403,
    "Even an Owner cannot replace an existing Alpha immutable Cart attribution",
  )
  // Keep this test a safe native checkout DENIAL: a fresh Owner Store block
  // (not self-grant revocation) causes the actual Mercur hook to refuse.
  await browser.send("Page.bringToFront")
  await q(
    "update da_browser_session set last_strong_auth_at=clock_timestamp(), last_activity_at=clock_timestamp() where status='active'",
  )
  assert.equal(
    (await betaSellerBlock("block", sellerGamma.id, gammaSellerId)).status,
    200,
  )
  assert.equal(
    await foundation.authorizeBuyerCheckout(
      hookProbeCart.id,
      nativeCustomer.id,
      [gammaSellerId],
    ),
    false,
    "Store Buyer Organization block overrides even protected Owner authority",
  )
  const hookRun = await completeCartWithSplitOrdersWorkflow(container).run({
    input: { cart_id: hookProbeCart.id },
    throwOnError: false,
  })
  const hookErrorText = (hookRun.errors ?? [])
    .map((entry: any) =>
      String(entry.error?.message ?? entry.error ?? entry.message ?? ""),
    )
    .join("\n")
  assert.match(
    hookErrorText,
    /B22_CHECKOUT_AUTHORIZATION_DENIED/,
    "Mercur validate must deny the protected Owner's Cart because its Store buyer block is active",
  )
  assert.equal(
    (
      await q("select count(*)::int n from order_group where cart_id=$1", [
        hookProbeCart.id,
      ])
    )[0].n,
    0,
  )
  const { data: hookOrderLinks } = await query.graph({
    entity: "order_cart",
    fields: ["order_id"],
    filters: { cart_id: hookProbeCart.id },
  })
  assert.equal(hookOrderLinks.length, 0)
  const { data: hookPaymentLinks } = await query.graph({
    entity: "cart_payment_collection",
    fields: ["payment_collection_id"],
    filters: { cart_id: hookProbeCart.id },
  })
  assert.equal(hookPaymentLinks.length, 0)
  const { data: hookCartAfter } = await query.graph({
    entity: "cart",
    fields: [
      "id",
      "total",
      "completed_at",
      "customer.id",
      "items.id",
      "items.offer.id",
      "items.offer.seller_id",
    ],
    filters: { id: hookProbeCart.id },
  })
  assert.equal(hookCartAfter.length, 1)
  assert.equal(Number(hookCartAfter[0].total), 0)
  assert.equal(hookCartAfter[0].completed_at, null)
  assert.equal(hookCartAfter[0].customer?.id, nativeCustomer.id)
  assert.equal(hookCartAfter[0].items.length, 1)
  assert.equal(hookCartAfter[0].items[0].offer?.id, hookProbeOffer.id)
  assert.equal(hookCartAfter[0].items[0].offer?.seller_id, gammaSellerId)
  assert.equal(
    (await betaSellerBlock("unblock", sellerGamma.id, gammaSellerId)).status,
    200,
  )
  assert.equal(
    await foundation.authorizeBuyerCheckout(
      hookProbeCart.id,
      nativeCustomer.id,
      [gammaSellerId],
    ),
    true,
    "Unblocking restores inherited Owner authority independently of an explicit grant",
  )
}
