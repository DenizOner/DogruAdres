import assert from 'node:assert/strict'
import { writeFileSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { ManagedChrome } from '../helpers/chrome-cdp'
import {
  classifyCdpExceptionDetails,
  computeTotp,
  Deadline,
  TerminalTestError,
  TestTimeoutError,
  TransientTestError,
  until as sharedUntil,
} from '../helpers/timing'

export async function until<T>(
  check: () => Promise<T | false | null | undefined>,
  timeoutMs = 30000,
  desc = 'condition',
): Promise<T> {
  return sharedUntil(check, timeoutMs, desc, { intervalMs: 150 })
}

export function otp(seed: string): string {
  return computeTotp(seed)
}

type CdpRuntimeResult = {
  exceptionDetails?: { text?: string }
  result: { value?: unknown; objectId?: string }
}
type CdpDocumentResult = { root: { nodeId: number } }
type CdpNodeResult = { nodeId?: number }
type CdpBoxModelResult = { model?: { content: number[] } }
type CdpCookieResult = { cookies: Array<{ name: string; value: string }> }
type CdpScreenshotResult = { data: string }

export class B19Chrome {
  private managed: ManagedChrome
  readonly http: Array<{ method: string; path: string; status: number; trustedTls: boolean; phase: string }> = []
  phase = 'init'
  onEvent?: (message: { method: string; params?: unknown }) => void
  private methodMap = new Map<string, string>()

  constructor(readonly origin: string, readonly label: string) {
    this.managed = new ManagedChrome({
      profilePrefix: 'chrome-b19-',
      profileBaseDir: process.env.B19_DIR || undefined,
      onEvent: (m) => {
        this.onEvent?.(m)
        const params = m.params && typeof m.params === 'object' && !Array.isArray(m.params)
          ? m.params as Record<string, unknown>
          : null
        if (m.method === 'Network.requestWillBeSent' && params) {
          const request = params.request && typeof params.request === 'object' && !Array.isArray(params.request)
            ? params.request as Record<string, unknown>
            : null
          if (typeof params.requestId === 'string' && typeof request?.method === 'string') {
            this.methodMap.set(params.requestId, request.method)
          }
        }
        if (m.method === 'Network.responseReceived' && params) {
          try {
            const r = params.response && typeof params.response === 'object' && !Array.isArray(params.response)
              ? params.response as Record<string, unknown>
              : null
            if (!r || typeof r.url !== 'string') return
            const u = new URL(r.url)
            if (u.origin === this.origin) {
              this.http.push({
                method: typeof params.requestId === 'string' ? this.methodMap.get(params.requestId) ?? '?' : '?',
                path: u.pathname,
                status: typeof r.status === 'number' ? r.status : 0,
                trustedTls: r.securityState === 'secure' && !!r.securityDetails,
                phase: this.phase,
              })
            }
          } catch {
            // Ignore malformed CDP response metadata; the test's explicit assertions remain authoritative.
          }
        }
      },
    })
  }

  async start(caCertPath?: string, certName?: string): Promise<void> {
    assert.equal(new URL(this.origin).protocol, 'https:', 'B19_HTTPS_REQUIRED')
    mkdirSync(join(this.managed.root, 'profile'), { recursive: true })
    writeFileSync(join(this.managed.root, 'ownership.json'), JSON.stringify({ label: this.label, root: this.managed.root }))
    await this.managed.start({ cdpStartupTimeoutMs: 45000, caCertPath, certName })
    writeFileSync(join(this.managed.root, 'pid.json'), JSON.stringify({ pid: this.managed.chrome?.pid, root: this.managed.root }))
    for (const m of ['Page.enable', 'DOM.enable', 'Runtime.enable', 'Network.enable', 'Security.enable']) await this.send(m)
    this.phase = 'nav'
    const nav = await this.send<{ errorText?: string }>('Page.navigate', { url: this.origin + '/personal' })
    assert.ok(!nav.errorText, `${this.label} nav failed: ${nav.errorText}`)
    await this.wait("!document.getElementById('login').hidden", 15000)
    assert.ok(this.http.some(r => r.path === '/personal' && r.status === 200 && r.trustedTls), `${this.label} B19_TRUSTED_HTTPS_REQUIRED`)
  }

  // CDP response shapes vary by protocol method; existing browser acceptance consumers read the method-specific payload dynamically.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  send<T = any>(method: string, params: object = {}, timeoutOrDeadline: number | Deadline = 25000, signal?: AbortSignal): Promise<T> {
    return this.managed.send<T>(method, params, timeoutOrDeadline, signal)
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- Browser-evaluated expressions return method-specific test fixture shapes.
  async eval<T = any>(expr: string, timeoutOrDeadline: number | Deadline = 25000, signal?: AbortSignal): Promise<T | undefined> {
    const r = await this.send<CdpRuntimeResult>('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true }, timeoutOrDeadline, signal)
    assert.ok(!r.exceptionDetails, `${this.label} eval: ${r.exceptionDetails?.text}`)
    return r.result?.value as T | undefined
  }

  private async evalForWait(expr: string, timeoutOrDeadline: number | Deadline, signal?: AbortSignal): Promise<unknown> {
    const r = await this.send<CdpRuntimeResult>('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true }, timeoutOrDeadline, signal)
    if (r.exceptionDetails) {
      throw classifyCdpExceptionDetails(r.exceptionDetails, `${this.label} wait`)
    }
    return r.result?.value
  }

  async wait(expr: string, ms = 25000): Promise<void> {
    const dl = Deadline.fromTimeout(ms, expr)
    try {
      await sharedUntil(
        async ({ remainingMs, signal }) => {
          const stepDl = dl.child(Math.max(250, Math.min(10000, remainingMs())), expr)
          try {
            return (await this.evalForWait(expr, stepDl, signal)) === true
          } catch (err) {
            if (err instanceof TerminalTestError) throw err
            if (err instanceof TestTimeoutError || err instanceof TransientTestError) return false
            throw err
          } finally {
            stepDl.dispose()
          }
        },
        dl,
        expr,
        { intervalMs: 150 },
      )
    } finally {
      dl.dispose()
    }
  }

  async click(sel: string): Promise<void> {
    // Use DOM CDP methods instead of eval with interpolated selector (avoids js/bad-code-sanitization)
    let box: CdpBoxModelResult | undefined
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const doc = await this.send<CdpDocumentResult>('DOM.getDocument', { depth: 0 })
        const found = await this.send<CdpNodeResult>('DOM.querySelector', { nodeId: doc.root.nodeId, selector: sel })
        if (!found?.nodeId) {
          if (attempt === 2) assert.ok(found?.nodeId, `${this.label} missing: ${sel}`)
          await new Promise((r) => setTimeout(r, 150))
          continue
        }
        await this.send('DOM.scrollIntoViewIfNeeded', { nodeId: found.nodeId })
        await this.eval("new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))")
        box = await this.send<CdpBoxModelResult>('DOM.getBoxModel', { nodeId: found.nodeId })
        if (box?.model) break
      } catch (err: unknown) {
        const message = err instanceof Error ? err.message : String(err)
        if (attempt === 2 || !message.includes('-32000')) throw err
      }
      await new Promise((r) => setTimeout(r, 150))
    }
    assert.ok(box?.model, `${this.label} no box: ${sel}`)
    const cx = (box.model.content[0] + box.model.content[4]) / 2
    const cy = (box.model.content[1] + box.model.content[5]) / 2
    for (const type of ['mousePressed', 'mouseReleased']) {
      await this.send('Input.dispatchMouseEvent', { type, x: cx, y: cy, button: 'left', clickCount: 1 })
    }
  }

  /** Drag from one element to another using real CDP mouse events (not synthetic DOM dispatch). */
  async drag(fromSel: string, toSel: string): Promise<void> {
    const doc = await this.send('DOM.getDocument', { depth: 0 })
    const fromNode = await this.send<CdpNodeResult>('DOM.querySelector', { nodeId: doc.root.nodeId, selector: fromSel })
    const toNode = await this.send<CdpNodeResult>('DOM.querySelector', { nodeId: doc.root.nodeId, selector: toSel })
    assert.ok(fromNode.nodeId && toNode.nodeId, `${this.label} drag: elements missing (${fromSel} -> ${toSel})`)
    await this.send('DOM.scrollIntoViewIfNeeded', { nodeId: fromNode.nodeId })
    const fromBox = await this.send<CdpBoxModelResult>('DOM.getBoxModel', { nodeId: fromNode.nodeId })
    const toBox = await this.send<CdpBoxModelResult>('DOM.getBoxModel', { nodeId: toNode.nodeId })
    assert.ok(fromBox.model && toBox.model, `${this.label} drag: getBoxModel failed`)
    const fx = (fromBox.model.content[0] + fromBox.model.content[4]) / 2
    const fy = (fromBox.model.content[1] + fromBox.model.content[5]) / 2
    const tx = (toBox.model.content[0] + toBox.model.content[4]) / 2
    const ty = (toBox.model.content[1] + toBox.model.content[5]) / 2
    await this.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: fx, y: fy, button: 'left', clickCount: 1 })
    const steps = 12
    for (let i = 1; i <= steps; i++) {
      await this.send('Input.dispatchMouseEvent', {
        type: 'mouseMoved', button: 'left',
        x: fx + (tx - fx) * i / steps,
        y: fy + (ty - fy) * i / steps,
      })
    }
    await this.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: tx, y: ty, button: 'left', clickCount: 1 })
  }


  /** Enable mobile viewport emulation and perform a real touch drag using CDP Input.dispatchTouchEvent. */
  async touchDrag(fromSel: string, toSel: string, viewportWidth = 390, viewportHeight = 844): Promise<void> {
    await this.send('Emulation.setDeviceMetricsOverride', {
      width: viewportWidth, height: viewportHeight, deviceScaleFactor: 2, mobile: true,
    })
    await this.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 1 })
    try {
      const doc = await this.send('DOM.getDocument', { depth: 0 })
      const fromNode = await this.send('DOM.querySelector', { nodeId: doc.root.nodeId, selector: fromSel })
      const toNode = await this.send('DOM.querySelector', { nodeId: doc.root.nodeId, selector: toSel })
      assert.ok(fromNode.nodeId && toNode.nodeId, `${this.label} touchDrag: elements missing (${fromSel} -> ${toSel})`)
      await this.send('DOM.scrollIntoViewIfNeeded', { nodeId: fromNode.nodeId })
      const fromBox = await this.send('DOM.getBoxModel', { nodeId: fromNode.nodeId })
      const toBox = await this.send('DOM.getBoxModel', { nodeId: toNode.nodeId })
      assert.ok(fromBox.model && toBox.model, `${this.label} touchDrag: getBoxModel failed`)
      const fx = (fromBox.model.content[0] + fromBox.model.content[4]) / 2
      const fy = (fromBox.model.content[1] + fromBox.model.content[5]) / 2
      const tx = (toBox.model.content[0] + toBox.model.content[4]) / 2
      const ty = (toBox.model.content[1] + toBox.model.content[5]) / 2
      const pt = (x: number, y: number) => [{ x, y, radiusX: 10, radiusY: 10, rotationAngle: 0, force: 1, id: 1 }]
      await this.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: pt(fx, fy) })
      const steps = 14
      for (let i = 1; i <= steps; i++) {
        await this.send('Input.dispatchTouchEvent', {
          type: 'touchMove',
          touchPoints: pt(fx + (tx - fx) * i / steps, fy + (ty - fy) * i / steps),
        })
      }
      await this.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
    } finally {
      await this.send('Emulation.clearDeviceMetricsOverride', {})
      await this.send('Emulation.setTouchEmulationEnabled', { enabled: false })
    }
  }
  /** Focus an element via CDP DOM.focus (no eval, no selector interpolation in JS). */
  async focusElement(sel: string): Promise<void> {
    const doc = await this.send('DOM.getDocument', { depth: 0 })
    const found = await this.send('DOM.querySelector', { nodeId: doc.root.nodeId, selector: sel })
    assert.ok(found.nodeId, `${this.label} focusElement: missing ${sel}`)
    await this.send('DOM.scrollIntoViewIfNeeded', { nodeId: found.nodeId })
    await this.send('DOM.focus', { nodeId: found.nodeId })
  }

  /** Call a JS function via CDP Runtime.callFunctionOn, passing arg as a CDP value (no string interpolation). */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- Runtime.callFunctionOn returns the caller's browser-side function result.
  async evalWithArg<T = any>(fn: string, arg: unknown): Promise<T | undefined> {
    const global = await this.send<CdpRuntimeResult>('Runtime.evaluate', { expression: 'window', returnByValue: false })
    const res = await this.send<CdpRuntimeResult>('Runtime.callFunctionOn', {
      objectId: global.result.objectId,
      functionDeclaration: fn,
      arguments: [{ value: arg }],
      returnByValue: true,
      awaitPromise: true,
    })
    if (res.exceptionDetails) throw Error(`${this.label} evalWithArg: ${res.exceptionDetails?.text}`)
    return res.result?.value as T | undefined
  }
  async input(sel: string, value: string): Promise<void> {
    await this.click(sel); await this.send('Input.insertText', { text: value })
  }

  async cookie(): Promise<string | undefined> {
    const r = await this.send<CdpCookieResult>('Network.getCookies', { urls: [this.origin] })
    return r.cookies.find((c) => c.name === 'da_session')?.value
  }

  async screenshot(path: string): Promise<void> {
    const r = await this.send<CdpScreenshotResult>('Page.captureScreenshot', { format: 'png' })
    writeFileSync(path, Buffer.from(r.data, 'base64'), { mode: 0o600 })
  }

  async close(): Promise<void> {
    await this.managed.close().catch(() => {})
  }
}
