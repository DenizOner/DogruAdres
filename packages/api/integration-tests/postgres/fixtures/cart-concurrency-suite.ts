import assert from "node:assert/strict"
import { spawn } from "node:child_process"
import { Client } from "@medusajs/framework/pg"

export interface CartConcurrencySuiteInput {
  container: any
  u: URL
  cartService: any
  query: any
  q: (sql: string, args?: unknown[]) => Promise<any[]>
  until: <T>(
    check: () => Promise<false | T | null | undefined>,
    timeoutMs?: number,
    desc?: string,
  ) => Promise<T>
  completeCartWithSplitOrdersWorkflow: any
  concurrentCart: any
  organizations: any[]
  nativeCustomer: any
}

export async function runCartConcurrencySuite(
  input: CartConcurrencySuiteInput,
): Promise<void> {
  const {
    container,
    u,
    cartService,
    query,
    q,
    until,
    completeCartWithSplitOrdersWorkflow,
    concurrentCart,
    organizations,
    nativeCustomer,
  } = input

  type NativeCartAttempt = { run?: any; error?: string }
  const startCartAttempt = (): Promise<NativeCartAttempt> =>
    completeCartWithSplitOrdersWorkflow(container)
      .run({
        input: { cart_id: concurrentCart.id },
        throwOnError: false,
      })
      .then(
        (run: any) => ({ run }),
        (error: unknown) => ({ error: String(error) }),
      )

  const concurrentBarrier = new Client({ connectionString: u.toString() })
  await concurrentBarrier.connect()
  let concurrentBarrierHeld = false
  let firstConcurrentAttempt: Promise<NativeCartAttempt> | undefined
  let secondaryProcessDone:
    | Promise<{ code: number | null; output: string }>
    | undefined
  let primaryAttempt: NativeCartAttempt | undefined
  let secondaryOutcome: { code: number | null; output: string } | undefined

  try {
    await concurrentBarrier.query("BEGIN")
    concurrentBarrierHeld = true
    const concurrentBarrierPid = (
      await concurrentBarrier.query("select pg_backend_pid()::int as pid")
    ).rows[0].pid as number
    await concurrentBarrier.query("LOCK TABLE order_group IN SHARE MODE")
    firstConcurrentAttempt = startCartAttempt()
    await until(
      async () => {
        const rows = await q(
          `select count(*)::int n from pg_locks l
            where l.locktype='relation' and l.relation='order_group'::regclass
              and l.mode='RowExclusiveLock' and l.granted=false
              and l.pid<>$1`,
          [concurrentBarrierPid],
        )
        return rows[0].n === 1
      },
      19000,
      "B22 first native process passed L and waits on OrderGroup INSERT",
    )
    assert.equal(
      (
        await q("select count(*)::int n from locking where id=$1", [
          concurrentCart.id,
        ])
      )[0].n,
      1,
      "First Medusa process must own the PostgreSQL Cart lock at L",
    )
    // Mercur 2.4.0 fixes #1677: lock TTL is now SECONDS, not milliseconds.
    // Assert the real persisted Cart lease while waiting at the PG barrier.
    const nativeLease = await q(
      "select owner_id, extract(epoch from (expiration - now()))::double precision as seconds_left from locking where id=$1",
      [concurrentCart.id],
    )
    assert.equal(
      nativeLease.length,
      1,
      "Task-owned native Cart must have exactly one persisted lease",
    )
    assert.equal(nativeLease[0].owner_id, null)
    const nativeLeaseSeconds = Number(nativeLease[0].seconds_left)
    assert.ok(
      Number.isFinite(nativeLeaseSeconds) &&
        nativeLeaseSeconds > 90 &&
        nativeLeaseSeconds <= 120,
      "Native Mercur 2.4 Cart lease must be bounded by roughly 120 seconds",
    )
    let output = ""
    let stderr = ""
    let started = false
    const classifiedStartupFailure = () => {
      // Logs can contain secrets; never echo them to CI or GitHub. Report
      // only a bounded, predefined diagnostic label and process phase.
      const source = (output + "\n" + stderr).toLowerCase()
      const phase = output.includes("B22_SECONDARY_NATIVE_INVOKED")
        ? "native-invoked"
        : output.includes("B22_SECONDARY_PG_LOCK_CONFLICT")
          ? "lock-confirmed"
          : output.includes("B22_SECONDARY_PROVIDER_READY")
            ? "provider-ready"
            : output.includes("B22_SECONDARY_SCOPE_READY")
              ? "scope-ready"
              : "before-script"
      const cause = /eaddrinuse|address already in use/i.test(source)
        ? "port-conflict"
        : /cannot find module|module not found|module resolution/i.test(source)
          ? "module-resolution"
          : /permission denied|eacces/i.test(source)
            ? "process-permission"
            : /relation .*does not exist|migration/i.test(source)
              ? "database-schema"
              : /failed to acquire lock|already locked/i.test(source)
                ? "lock-conflict"
                : /connection refused|econnrefused/i.test(source)
                  ? "connection-refused"
                  : /error running script|assertionerror/i.test(source)
                    ? "script-error"
                    : "unclassified"
      return "phase=" + phase + "; category=" + cause
    }
    let resolveStarted!: () => void
    let rejectStarted!: (reason: Error) => void
    const secondInvoked = new Promise<void>((resolve, reject) => {
      resolveStarted = resolve
      rejectStarted = reject
    })
    // medusa exec may run under Node even when the CI parent is Bun.
    // Use the existing installed Bun CLI explicitly for its `run` command.
    const secondary = spawn(
      "bun",
      ["run", "medusa", "exec", "./integration-tests/postgres/store-ui.exec.ts"],
      {
        cwd: process.cwd(),
        env: { ...process.env, B22_SECOND_PROCESS_CART_ID: concurrentCart.id },
        stdio: ["ignore", "pipe", "pipe"],
        signal: AbortSignal.timeout(60000),
      },
    )
    secondaryProcessDone = new Promise((resolve) => {
      secondary.stdout?.on("data", (chunk: Buffer) => {
        output = (output + String(chunk)).slice(-16000)
        if (
          !started &&
          output.includes("B22_SECONDARY_PG_LOCK_CONFLICT") &&
          output.includes("B22_SECONDARY_NATIVE_INVOKED")
        ) {
          started = true
          resolveStarted()
        }
      })
      // Keep any native Medusa diagnostics only in process-local memory.
      // Report a fixed classification, never raw logs or environment.
      secondary.stderr?.on("data", (chunk: Buffer) => {
        stderr = (stderr + String(chunk)).slice(-16000)
      })
      secondary.on("error", () => {
        if (!started)
          rejectStarted(Error("B22 secondary Medusa process could not start"))
        resolve({ code: null, output })
      })
      secondary.on("close", (code: number | null) => {
        if (!started)
          rejectStarted(
            Error(
              "B22 secondary process did not reach native workflow; exit=" +
                String(code) +
                "; " +
                classifiedStartupFailure(),
            ),
          )
        resolve({ code, output })
      })
    })
    await secondInvoked
    assert.equal(
      (
        await q("select count(*)::int n from order_group where cart_id=$1", [
          concurrentCart.id,
        ])
      )[0].n,
      0,
      "Both processes must overlap before the first OrderGroup write",
    )
    await concurrentBarrier.query("ROLLBACK")
    concurrentBarrierHeld = false
    primaryAttempt = await firstConcurrentAttempt
    secondaryOutcome = await secondaryProcessDone
  } finally {
    if (concurrentBarrierHeld) await concurrentBarrier.query("ROLLBACK")
    await concurrentBarrier.end()
    if (firstConcurrentAttempt) await firstConcurrentAttempt
    if (secondaryProcessDone) await secondaryProcessDone
  }

  assert.equal(primaryAttempt?.error, undefined)
  assert.equal(
    primaryAttempt?.run?.errors?.length ?? 0,
    0,
    "First native process must complete its authorized Cart",
  )
  assert.equal(
    secondaryOutcome?.code,
    0,
    "Independent native Medusa process must complete its safe retry",
  )
  assert.ok(
    secondaryOutcome?.output.includes("B22_SECONDARY_NATIVE_DENIED") ||
      secondaryOutcome?.output.includes("B22_SECONDARY_NATIVE_SUCCESS"),
    "Independent native process must return a classified safe result",
  )
  const concurrentGroups = await q(
    "select id from order_group where cart_id=$1",
    [concurrentCart.id],
  )
  assert.equal(
    concurrentGroups.length,
    1,
    "Independent native Medusa processes must persist exactly one OrderGroup",
  )
  assert.equal(
    primaryAttempt?.run?.result?.order_group_id,
    concurrentGroups[0].id,
  )
  const { data: concurrentOrderLinks } = await query.graph({
    entity: "order_cart",
    fields: ["order_id"],
    filters: { cart_id: concurrentCart.id },
  })
  assert.equal(
    concurrentOrderLinks.length,
    1,
    "Independent processes must persist exactly one Order",
  )
  assert.ok((await cartService.retrieveCart(concurrentCart.id)).completed_at)
  const { data: concurrentPaymentLinks } = await query.graph({
    entity: "cart_payment_collection",
    fields: ["payment_collection_id"],
    filters: { cart_id: concurrentCart.id },
  })
  assert.equal(concurrentPaymentLinks.length, 0)
  const concurrentAttribution = await q(
    "select organization_id,customer_id from da_buyer_cart_attribution where cart_id=$1",
    [concurrentCart.id],
  )
  assert.equal(concurrentAttribution.length, 1)
  assert.equal(concurrentAttribution[0].organization_id, organizations[1].id)
  assert.equal(concurrentAttribution[0].customer_id, nativeCustomer.id)
}
