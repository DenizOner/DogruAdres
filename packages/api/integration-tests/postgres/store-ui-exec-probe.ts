import { completeCartWithSplitOrdersWorkflow } from "@mercurjs/core/workflows"
import { until } from "./managed-chrome-browser"
import { otp } from "./managed-chrome-browser"

export type ProbeResult =
  | { action: "continue" }
  | { action: "exit"; code: number }
  | { action: "return" }

export async function runB22ProbeSections(
  container: any,
  u: URL,
  preparing: boolean,
): Promise<ProbeResult> {
  // An independent real Medusa process uses the same task-owned Cart
  // while the primary process is past L and paused before OrderGroup INSERT.
  const abruptExitKey = process.env.B22_ABRUPT_LOCK_TEST_KEY
  if (abruptExitKey) {
    if (preparing) throw Error("REFUSED: abrupt lock test requires preparing=false")
    if (process.env.DOGRUADRES_B22_PG_LOCK_TEST !== "true")
      throw Error("REFUSED: abrupt lock test requires DOGRUADRES_B22_PG_LOCK_TEST=true")
    if (!/^b22-pg-process-exit:[0-9a-f]{16}$/.test(abruptExitKey))
      throw Error("REFUSED: invalid abrupt lock test key")
    await container.resolve("locking").acquire(abruptExitKey, { expire: 1 })
    process.stdout.write("B22_TASK_PROVIDER_LOCK_BEFORE_ABRUPT_EXIT\n", () =>
      process.exit(86),
    )
    await new Promise<void>(() => {})
    return { action: "return" }
  }

  // Genuine Medusa Redis provider, isolated from PostgreSQL checkout.
  const redisProbeKey = process.env.B22_REDIS_PROBE_KEY
  if (redisProbeKey) {
    if (preparing) throw Error("REFUSED: redis probe requires preparing=false")
    if (process.env.DOGRUADRES_B22_PG_LOCK_TEST !== "false")
      throw Error("REFUSED: redis probe requires DOGRUADRES_B22_PG_LOCK_TEST=false")
    if (process.env.DOGRUADRES_B22_REDIS_LOCK_TEST !== "true")
      throw Error("REFUSED: redis probe requires DOGRUADRES_B22_REDIS_LOCK_TEST=true")
    if (process.env.LOCKING_REDIS_URL !== "redis://127.0.0.1:6379")
      throw Error("REFUSED: redis probe requires LOCKING_REDIS_URL=redis://127.0.0.1:6379")
    if (!/^b22-redis-process-exit:[0-9a-f]{16}$/.test(redisProbeKey))
      throw Error("REFUSED: invalid redis probe key")
    const mode = process.env.B22_REDIS_PROBE_MODE
    if (!["crash", "recover", "native-lock-check", "native-complete"].includes(mode ?? ""))
      throw Error("REFUSED: invalid redis probe mode")
    const redisLock = container.resolve("locking")
    if (mode === "native-lock-check" || mode === "native-complete") {
      const cartId = process.env.B22_REDIS_NATIVE_CART_ID ?? ""
      if (!/^cart_[A-Za-z0-9_-]+$/.test(cartId))
        throw Error("REFUSED: native Redis probe is restricted to its task-owned Cart")
      if (mode === "native-lock-check") {
        let acquired = false
        try {
          await redisLock.acquire(cartId, { expire: 2 })
          acquired = true
        } catch (error) {
          if (!/Failed to acquire lock/i.test(String(error)))
            throw Error("REFUSED: unexpected lock error")
        } finally {
          if (acquired) await redisLock.release(cartId)
        }
        if (acquired !== false)
          throw Error("REFUSED: live native Redis Cart lock may not be stolen")
        process.stdout.write("B22_REDIS_NATIVE_CART_LOCK_DENIED\n")
        return { action: "return" }
      }
      process.stdout.write(
        "OBSERVED B22 native Redis retry child entered workflow probe\n",
      )
      const classify = (value: unknown) => {
        const message = String(value ?? "")
        if (/B22_CHECKOUT_AUTHORIZATION_DENIED/i.test(message)) return "buyer-denied"
        if (/Failed to acquire lock|lock.*(busy|acquire)/i.test(message))
          return "lock-denied"
        if (
          /SkipExecutionError|transaction.*(already|active)|already.*transaction/i.test(
            message,
          )
        )
          return "transaction-conflict"
        if (/already exists|duplicate key|unique constraint/i.test(message))
          return "duplicate-conflict"
        if (/payment.*session/i.test(message)) return "payment-session"
        if (/timeout|timed out/i.test(message)) return "timeout"
        if (/cannot read properties|undefined/i.test(message))
          return "invalid-workflow-state"
        return "unclassified"
      }
      const nativeRunner = completeCartWithSplitOrdersWorkflow(container)
      if (process.env.B22_REDIS_INSPECT_STORED_STATE === "true") {
        let storedState = "unavailable"
        let queryOutput = "unknown"
        try {
          const existing = await nativeRunner.getRunningTransaction(
            "b22-native-redis-cart-" + cartId,
          )
          const currentState = String(existing.getState())
          storedState =
            /^(?:not_started|invoking|done|failed|reverted|compensating)$/.test(
              currentState,
            )
              ? currentState
              : "other"
          const invocation = (existing.getContext() as any)?.invoke
          queryOutput =
            invocation && typeof invocation === "object"
              ? String(
                Object.prototype.hasOwnProperty.call(invocation, "order-cart-query"),
              )
              : "unknown"
        } catch {}
        process.stdout.write(
          "OBSERVED B22 Redis stored checkpoint before retry: state=" +
            storedState +
            " exact_query_output_key=" +
            queryOutput +
            "\n",
        )
      }
      let completed: any, runException: unknown
      try {
        completed = await nativeRunner.run({
          input: { cart_id: cartId },
          context: { transactionId: "b22-native-redis-cart-" + cartId },
          throwOnError: false,
        })
      } catch (error) {
        runException = error
      }
      const nativeErrors = Array.isArray(completed?.errors) ? completed.errors : []
      const nativeErrorText = [
        ...(runException ? [runException] : []),
        ...nativeErrors.map((x: any) => x.error ?? x.message ?? x),
      ].map((x: any) => String(x?.message ?? x)).join(" ")
      const nativeCategory = classify(nativeErrorText)
      const firstNativeFailure = (
        runException ?? nativeErrors[0]?.error ?? nativeErrors[0]
      ) as { name?: unknown; message?: unknown; stack?: unknown } | undefined
      const failureName = String(firstNativeFailure?.name ?? "")
      const safeFailureType =
        /^(?:TypeError|ReferenceError|MedusaError|Error|SkipExecutionError)$/.test(
          failureName,
        )
          ? failureName
          : "unknown"
      const readField = String(firstNativeFailure?.message ?? "").match(
        /Cannot read properties of (?:undefined|null) \(reading '([A-Za-z_]{1,32})'\)/,
      )?.[1] ?? "unknown"
      const sourceFrame = String(firstNativeFailure?.stack ?? "").match(
        /(@medusajs|@mercurjs)\/([A-Za-z0-9_-]+)\/[^\n)]*\/([A-Za-z0-9_-]+)\.(?:js|ts):([0-9]{1,5})/,
      )
      const safeFrame = sourceFrame
        ? sourceFrame[1].slice(1) + "-" + sourceFrame[2] + "/" + sourceFrame[3] + ":" + sourceFrame[4]
        : "unverified"
      const nativeGroup = String(completed?.result?.order_group_id ?? "")
      process.stdout.write(
        "OBSERVED B22 native Redis retry child: thrown=" +
          String(runException !== undefined) +
          " errors=" +
          String(nativeErrors.length) +
          " group_id_present=" +
          String(/^og_[A-Za-z0-9_-]+$/.test(nativeGroup)) +
          " error_category=" +
          nativeCategory +
          " error_type=" +
          safeFailureType +
          " missing_field=" +
          readField +
          " package_frame=" +
          safeFrame +
          "\n",
      )
      if (
        runException !== undefined ||
        nativeErrors.length > 0 ||
        !/^og_[A-Za-z0-9_-]+$/.test(nativeGroup)
      )
        throw Error(
          "B22 native Redis retry child incomplete: " +
            nativeCategory +
            ", errors=" +
            String(nativeErrors.length),
        )
      process.stdout.write("B22_REDIS_NATIVE_CART_RECOVERED\n")
      return { action: "return" }
    }
    if (mode === "crash") {
      await redisLock.acquire(redisProbeKey, { expire: 25 })
      process.stdout.write("B22_REDIS_NATIVE_LOCK_BEFORE_EXIT\n", () =>
        process.exit(86),
      )
      await new Promise<void>(() => {})
      return { action: "return" }
    }
    let initiallyAcquired = false
    try {
      await redisLock.acquire(redisProbeKey, { expire: 2 })
      initiallyAcquired = true
    } catch (error) {
      if (!/Failed to acquire lock/i.test(String(error)))
        throw Error("REFUSED: unexpected lock error")
    } finally {
      if (initiallyAcquired) await redisLock.release(redisProbeKey)
    }
    if (initiallyAcquired)
      throw Error("REFUSED: second process must deny active Redis lock")
    let recovered = false
    await until(
      async () => {
        try {
          await redisLock.acquire(redisProbeKey, { expire: 3 })
          recovered = true
          return true
        } catch (error) {
          if (!/Failed to acquire lock/i.test(String(error)))
            throw Error("REFUSED: unexpected lock error")
          return false
        }
      },
      35000,
      "B22 Redis lock recovery after process exit and TTL",
    )
    if (!recovered) throw Error("REFUSED: Redis lock recovery failed")
    if (!(await redisLock.release(redisProbeKey)))
      throw Error("REFUSED: Redis lock release failed")
    process.stdout.write("B22_REDIS_NATIVE_LOCK_RECOVERED_AFTER_TTL\n")
    return { action: "return" }
  }

  const secondaryCartId = process.env.B22_SECOND_PROCESS_CART_ID
  if (secondaryCartId) {
    if (preparing) throw Error("REFUSED: secondary cart test requires preparing=false")
    if (process.env.DOGRUADRES_B22_PG_LOCK_TEST !== "true")
      throw Error("REFUSED: secondary cart test requires DOGRUADRES_B22_PG_LOCK_TEST=true")
    if (!/^cart_[A-Za-z0-9_-]+$/.test(secondaryCartId))
      throw Error("REFUSED: invalid secondary cart ID")
    process.stdout.write("B22_SECONDARY_SCOPE_READY\n")
    const locking = container.resolve("locking")
    process.stdout.write("B22_SECONDARY_PROVIDER_READY\n")
    let acquired = false
    try {
      await locking.acquire(secondaryCartId)
      acquired = true
    } catch (error) {
      if (!/Failed to acquire lock/i.test(String(error)))
        throw Error("REFUSED: unexpected lock error")
    } finally {
      if (acquired) await locking.release(secondaryCartId)
    }
    if (acquired !== false)
      throw Error(
        "REFUSED: independent process cannot acquire a Cart lock held by another process",
      )
    process.stdout.write("B22_SECONDARY_PG_LOCK_CONFLICT\n")
    const secondWorkflow = completeCartWithSplitOrdersWorkflow(container).run({
      input: { cart_id: secondaryCartId },
      throwOnError: false,
    })
    process.stdout.write("B22_SECONDARY_NATIVE_INVOKED\n")
    const result = await secondWorkflow
    const errors = (result.errors ?? [])
      .map(
        (entry: any) =>
          String(entry.error?.message ?? entry.error ?? entry.message ?? ""),
      )
      .join("\n")
    if (errors) {
      if (
        !/B22_CHECKOUT_AUTHORIZATION_DENIED|cart.*(already|completed)|Failed to acquire lock|lock.*(acquire|timeout|busy)/i.test(
          errors,
        )
      )
        throw Error("REFUSED: second native checkout failed with unrecognized reason")
      process.stdout.write("B22_SECONDARY_NATIVE_DENIED\n")
    } else {
      if (!/^og_[A-Za-z0-9_-]+$/.test(String(result.result?.order_group_id ?? "")))
        throw Error("REFUSED: unexpected order group id")
      process.stdout.write("B22_SECONDARY_NATIVE_SUCCESS\n")
    }
    return { action: "return" }
  }

  return { action: "continue" }
}
