import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'

export class DeliveryStore {
  constructor(filePath, maxEntries = 20000) {
    if (typeof filePath !== 'string' || !filePath) throw Error('Delivery store path is required')
    if (!Number.isSafeInteger(maxEntries) || maxEntries < 100) throw Error('Delivery store capacity is invalid')
    this.filePath = filePath
    this.maxEntries = maxEntries
    this.ids = new Set()
    this.loaded = false
    this.writeQueue = Promise.resolve()
  }

  async load() {
    if (this.loaded) return
    await mkdir(dirname(this.filePath), { recursive: true, mode: 0o700 })
    let raw
    try { raw = await readFile(this.filePath, 'utf8') }
    catch (error) {
      if (error.code === 'ENOENT') { this.loaded = true; return }
      throw error
    }
    let parsed
    try { parsed = JSON.parse(raw) }
    catch { throw Error('Webhook delivery store is corrupt; refusing to reset deduplication history') }
    if (parsed?.schema !== 'PR-GATE-DELIVERIES-v1' || !Array.isArray(parsed.ids) ||
        parsed.ids.some(id => typeof id !== 'string' || !id))
      throw Error('Webhook delivery store has an unsupported or invalid schema')
    this.ids = new Set(parsed.ids.slice(-this.maxEntries))
    this.loaded = true
  }

  async has(id) {
    await this.load()
    return this.ids.has(id)
  }

  async markProcessed(id) {
    if (typeof id !== 'string' || !id) throw Error('Webhook delivery ID is required')
    await this.load()
    this.writeQueue = this.writeQueue.then(async () => {
      if (this.ids.has(id)) return
      const next = [...this.ids, id].slice(-this.maxEntries)
      const temp = this.filePath + '.tmp-' + process.pid + '-' + Date.now()
      await writeFile(temp, JSON.stringify({ schema: 'PR-GATE-DELIVERIES-v1', ids: next }) + '\n', { mode: 0o600, flag: 'wx' })
      await rename(temp, this.filePath)
      this.ids = new Set(next)
    })
    return this.writeQueue
  }
}
