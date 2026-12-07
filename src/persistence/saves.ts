import type { ChangeSet, Element, Id, NameGrid } from "../domain/model.ts"
import { changeAfter, changeBefore, changeId } from "../domain/model.ts"
import { freshStamp } from "../domain/path/path.ts"
import type { DocumentRead } from "../engine/document.ts"
import {
  elementBound,
  encodePage,
  encodePayload,
  pageLimits,
  type Payload,
  payloadBytes,
  type PayloadEntry,
  type PayloadRef,
  refKey
} from "./format/codec.ts"
import { elementPayloads, type Locator, type PayloadPageInfo } from "./format/locator.ts"
import {
  type GridRecord,
  type HeadRecord,
  keyBytes,
  type MetaRecord,
  type PageRecord,
  type PayloadRecord,
  saveStores,
  type SlotKey,
  type SlotRecord,
  storeLimits,
  stores
} from "./format/records.ts"

export interface FrozenPage {
  readonly page: number
  readonly members: ReadonlyArray<Element>
  readonly at: Float64Array
  readonly refs: ReadonlyArray<ReadonlyArray<string>>
}

export interface SaveTarget {
  readonly revision: number
  readonly dirtyGeneration: number
  readonly pages: ReadonlyArray<FrozenPage>
  readonly emptied: ReadonlyArray<number>
  readonly payloads: ReadonlyArray<readonly [PayloadRef, Payload]>
  readonly removed: ReadonlyArray<Id>
  readonly meta: MetaRecord | null
  readonly grid: NameGrid | null
  readonly texts: ReadonlyMap<Id, number>
}

export interface MetaSource {
  meta(document: DocumentRead): MetaRecord
}

export type SaveResult =
  | {
    readonly kind: "saved"
    readonly at: HeadRecord
    readonly records: number
    readonly payloadPages: ReadonlyArray<PayloadPageInfo>
  }
  | { readonly kind: "fenced" }
  | { readonly kind: "failed"; readonly reason: string }

export interface CompactPlan {
  readonly from: ReadonlyArray<number>
  readonly into: number
  readonly entries: ReadonlyArray<PayloadEntry>
}

export const saveTiming = {
  idleMs: 300,
  maxMs: 2000,
  sliceMs: 1,
  batch: 32,
  stepMs: 16
} as const

export class Dirty {
  generation = 0
  oldestAt: number | null = null
  lastAt = 0
  private readonly ids = new Map<Id, number>()
  private readonly pages = new Map<number, number>()
  private readonly removed = new Map<Id, number>()
  private readonly repairs = new Set<Id>()
  private metaMark = 0
  private gridMark = 0

  get any(): boolean {
    return this.ids.size > 0 || this.pages.size > 0 || this.removed.size > 0 || this.metaMark > 0 ||
      this.gridMark > 0
  }

  private touch(now: number): number {
    this.lastAt = now
    this.oldestAt ??= now
    return ++this.generation
  }

  mark(changeSet: ChangeSet, now: number): void {
    const generation = this.touch(now)
    const elements = changeSet.elements
    let images = false
    let counted = false
    for (let i = 0; i < elements.length; i++) {
      const change = elements[i]!
      this.ids.set(changeId(change), generation)
      const before = changeBefore(change)
      const after = changeAfter(change)
      if (!images && (before?.type === "image" || after?.type === "image")) images = true
      if (!counted && (before === null || after === null)) counted = true
    }
    const moves = changeSet.moves
    if (moves !== undefined) for (const move of moves) for (const id of move.ids) this.ids.set(id, generation)
    if (changeSet.canvas !== undefined || changeSet.name !== undefined || images || counted) this.metaMark = generation
    if (changeSet.grid !== undefined) {
      this.gridMark = generation
      this.metaMark = generation
    }
  }

  markRepairs(ids: Iterable<Id>): void {
    for (const id of ids) this.repairs.add(id)
  }

  markIds(ids: Iterable<Id>, now: number): void {
    const generation = this.touch(now)
    for (const id of ids) this.ids.set(id, generation)
  }

  markAll(document: DocumentRead, now: number): void {
    this.markIds(document.byId.keys(), now)
    this.metaMark = this.generation
    this.gridMark = this.generation
  }

  markMeta(now: number): void {
    this.metaMark = this.touch(now)
  }

  due(now: number): boolean {
    if (!this.any || this.oldestAt === null) return false
    return now - this.lastAt >= saveTiming.idleMs || now - this.oldestAt >= saveTiming.maxMs
  }

  freeze(document: DocumentRead, locator: Locator, meta: MetaSource): SaveTarget {
    const generation = this.generation
    const byId = document.byId
    for (const id of this.repairs) if (!this.ids.has(id)) this.ids.set(id, generation)
    this.repairs.clear()
    for (const [id] of this.ids) {
      const page = locator.pageOf.get(id)
      if (byId.has(id)) {
        this.pages.set(page ?? locator.place(id), generation)
        this.removed.delete(id)
      } else if (page !== undefined) {
        locator.unplace(id)
        this.pages.set(page, generation)
        this.removed.set(id, generation)
      }
    }
    this.ids.clear()
    const texts = new Map<Id, number>()
    const versionOf = (id: Id, text: string) => {
      const version = locator.textVersion(id, text)
      texts.set(id, version)
      return version
    }
    const frozen: Array<FrozenPage> = []
    const emptied: Array<number> = []
    const payloads: Array<readonly [PayloadRef, Payload]> = []
    const queued = new Set<string>()
    const pending: Array<readonly [PayloadRef, Payload]> = []
    const freezePage = (page: number, members: ReadonlyArray<Element>, at: Float64Array) => {
      const refs: Array<ReadonlyArray<string>> = []
      for (const element of members) {
        pending.length = 0
        const keys = elementPayloads(element, versionOf, pending)
        refs.push(keys)
        for (let k = 0; k < keys.length; k++) {
          const key = keys[k]!
          if (locator.payloadPageOf.has(key) || queued.has(key)) continue
          queued.add(key)
          payloads.push(pending[k]!)
        }
      }
      frozen.push({ page, members, at, refs })
    }
    for (const page of Array.from(this.pages.keys())) {
      const ids = locator.members.get(page)
      if (ids === undefined || ids.size === 0) {
        locator.dropPage(page)
        emptied.push(page)
        continue
      }
      const members: Array<Element> = []
      const at = new Float64Array(ids.size * 2)
      let bytes = 64
      for (const id of ids) {
        const element = document.placed(id, at, members.length * 2)
        if (element === undefined) throw new Error(`page ${page} lists ${id}, which the document lacks`)
        members.push(element)
        bytes += elementBound(element)
      }
      if (bytes <= pageLimits.pageBytes) {
        freezePage(page, members, at)
        continue
      }
      let from = 0
      let groupBytes = 64
      let target = page
      const flush = (end: number) => {
        const group = members.slice(from, end)
        if (target !== page) for (const element of group) locator.move(element.id, target)
        this.pages.set(target, generation)
        freezePage(target, group, at.slice(from * 2, end * 2))
        from = end
        groupBytes = 64
        target = locator.newPage()
      }
      for (let i = 0; i < members.length; i++) {
        const size = elementBound(members[i]!)
        if (i > from && groupBytes + size > pageLimits.pageBytes) flush(i)
        groupBytes += size
      }
      flush(members.length)
      locator.dropPage(target)
    }
    return {
      revision: document.revision,
      dirtyGeneration: generation,
      pages: frozen,
      emptied,
      payloads,
      removed: Array.from(this.removed.keys()),
      meta: this.metaMark > 0 ? meta.meta(document) : null,
      grid: this.gridMark > 0 ? document.grid : null,
      texts
    }
  }

  ack(target: SaveTarget): void {
    const generation = target.dirtyGeneration
    for (const [page, mark] of this.pages) if (mark <= generation) this.pages.delete(page)
    for (const [id, mark] of this.removed) if (mark <= generation) this.removed.delete(id)
    if (this.metaMark <= generation) this.metaMark = 0
    if (this.gridMark <= generation) this.gridMark = 0
    if (!this.any) this.oldestAt = null
  }
}

export type HeadRow = "present" | "absent"

export interface WriteContext {
  readonly db: IDBDatabase
  readonly head: HeadRecord
  readonly row: HeadRow
  readonly locator: Locator
  readonly now: () => number
}

type Task = () => IDBRequest

const packPayloads = (
  payloads: ReadonlyArray<readonly [PayloadRef, Payload]>
): Array<Array<readonly [PayloadRef, Payload]>> => {
  const groups: Array<Array<readonly [PayloadRef, Payload]>> = []
  let group: Array<readonly [PayloadRef, Payload]> = []
  let bytes = 0
  for (const entry of payloads) {
    const size = Math.ceil((payloadBytes(entry[1]) + 8) / 8) * 8
    if (group.length > 0 && bytes + size > pageLimits.pageBytes) {
      groups.push(group)
      group = []
      bytes = 0
    }
    group.push(entry)
    bytes += size
  }
  if (group.length > 0) groups.push(group)
  return groups
}

const gridBlocks = (grid: NameGrid): Array<ReadonlyArray<ReadonlyArray<string>>> => {
  const blocks: Array<ReadonlyArray<ReadonlyArray<string>>> = []
  for (let i = 0; i < grid.rows.length; i += storeLimits.gridRows) {
    blocks.push(grid.rows.slice(i, i + storeLimits.gridRows))
  }
  return blocks
}

const rowsBytes = (rows: ReadonlyArray<ReadonlyArray<string>>): number => {
  let n = 16
  for (const row of rows) for (const cell of row) n += 8 + cell.length * 2
  return n
}

interface Transaction {
  readonly tx: IDBTransaction
  readonly keys: Array<SlotKey>
  records: number
}

const feed = (
  ctx: WriteContext,
  tasks: ReadonlyArray<Task>,
  finish: () => void
): () => void => {
  let at = 0
  const step = (): void => {
    const start = ctx.now()
    let last: IDBRequest | null = null
    let issued = 0
    while (at < tasks.length) {
      last = tasks[at++]!()
      const spent = ctx.now() - start
      if (spent >= saveTiming.stepMs || (++issued >= saveTiming.batch && spent >= saveTiming.sliceMs)) break
    }
    if (last === null) finish()
    else last.onsuccess = at < tasks.length ? step : finish
  }
  return step
}

const runSave = (
  ctx: WriteContext,
  build: (run: Transaction) => ReadonlyArray<Task>,
  removed: ReadonlyArray<Id>,
  maintenance: boolean,
  done: (result: SaveResult) => void,
  payloadPages: ReadonlyArray<PayloadPageInfo>
): () => void => {
  let tx: IDBTransaction
  try {
    tx = ctx.db.transaction(saveStores, "readwrite")
  } catch (error) {
    done({ kind: "failed", reason: String(error) })
    return () => {}
  }
  const run: Transaction = { tx, keys: [], records: 0 }
  let fenced = false
  let next: HeadRecord | null = null
  let settled = false
  const settle = (result: SaveResult) => {
    if (settled) return
    settled = true
    done(result)
  }
  tx.oncomplete = () => {
    if (next === null) settle({ kind: "failed", reason: "incomplete" })
    else settle({ kind: "saved", at: next, records: run.records, payloadPages })
  }
  tx.onabort = () => settle(fenced ? { kind: "fenced" } : { kind: "failed", reason: String(tx.error ?? "aborted") })
  const heads = tx.objectStore(stores.heads)
  const expected = ctx.head
  const read = heads.get(expected.project)
  read.onsuccess = () => {
    const found = read.result as HeadRecord | undefined
    const stored = ctx.row === "absent" ? found === undefined ? expected : undefined : found
    if (stored === undefined || stored.epoch !== expected.epoch || stored.incarnation !== expected.incarnation) {
      fenced = true
      tx.abort()
      return
    }
    const tasks = build(run)
    const finish = () => {
      const seq = stored.seq + 1
      let bytes = 64
      for (const key of run.keys) bytes += keyBytes(key)
      for (const id of removed) bytes += 16 + id.length * 2
      const reload = run.keys.length > storeLimits.bridgeKeys || bytes > storeLimits.slotBytes
      const base = { project: expected.project, incarnation: expected.incarnation, slot: seq % storeLimits.slots, seq }
      const slot: SlotRecord = reload
        ? { ...base, reload: true }
        : { ...base, bytes, keys: run.keys, removed, maintenance }
      tx.objectStore(stores.slots).put(slot)
      next = {
        project: expected.project,
        incarnation: expected.incarnation,
        epoch: expected.epoch,
        seq,
        nextPage: Math.max(stored.nextPage, ctx.locator.nextPage),
        nextPayloadPage: Math.max(stored.nextPayloadPage, ctx.locator.nextPayloadPage)
      }
      heads.put(next)
      run.records += maintenance ? 0 : 2
    }
    feed(ctx, tasks, finish)()
  }
  return () => {
    if (!settled) {
      try {
        tx.abort()
      } catch {
        settle({ kind: "failed", reason: "aborted" })
      }
    }
  }
}

export const writeTarget = (
  ctx: WriteContext,
  target: SaveTarget,
  done: (result: SaveResult) => void
): () => void => {
  const { project, incarnation } = ctx.head
  const payloadPages: Array<PayloadPageInfo> = []
  const texts = { versionOf: (id: Id) => target.texts.get(id) ?? 0 }
  return runSave(ctx, (run) => {
    const pages = run.tx.objectStore(stores.pages)
    const payloadStore = run.tx.objectStore(stores.payloads)
    const tasks: Array<Task> = []
    for (const group of packPayloads(target.payloads)) {
      tasks.push(() => {
        const encoded = encodePayload(group)
        const page = ctx.locator.nextPayloadPage++
        const version = freshStamp()
        const bytes = encoded.entries.reduce((n, entry) => n + entry.length, 0)
        const record: PayloadRecord = {
          project,
          incarnation,
          page,
          format: 1,
          version,
          data: encoded.data,
          entries: encoded.entries,
          liveBytes: bytes
        }
        payloadPages.push({ page, version, entries: encoded.entries, bytes, live: 0 })
        run.keys.push({ kind: "payload", page, version, bytes: encoded.data.byteLength, deleted: false })
        run.records++
        return payloadStore.put(record)
      })
    }
    for (const frozen of target.pages) {
      tasks.push(() => {
        const data = encodePage(frozen.members, texts, frozen.at)
        const version = freshStamp()
        const record: PageRecord = { project, incarnation, page: frozen.page, format: 1, version, data }
        run.keys.push({ kind: "page", page: frozen.page, version, bytes: data.byteLength, deleted: false })
        run.records++
        return pages.put(record)
      })
    }
    for (const page of target.emptied) {
      tasks.push(() => {
        run.keys.push({ kind: "page", page, version: 0, bytes: 0, deleted: true })
        run.records++
        return pages.delete([project, incarnation, page])
      })
    }
    const blocks = target.grid === null ? null : gridBlocks(target.grid)
    if (blocks !== null) {
      const grid = run.tx.objectStore(stores.grid)
      blocks.forEach((rows, block) => {
        tasks.push(() => {
          const record: GridRecord = { project, incarnation, block, rows }
          run.keys.push({ kind: "grid", block, bytes: rowsBytes(rows), deleted: false })
          run.records++
          return grid.put(record)
        })
      })
      tasks.push(() => {
        run.records++
        return grid.delete(IDBKeyRange.bound([project, incarnation, blocks.length], [project, incarnation, Infinity]))
      })
    }
    if (target.meta !== null) {
      const meta = blocks === null ? target.meta : { ...target.meta, blocks: blocks.length }
      tasks.push(() => {
        run.keys.push({ kind: "meta", bytes: 256 })
        run.records++
        return run.tx.objectStore(stores.meta).put(meta)
      })
    }
    return tasks
  }, target.removed, false, done, payloadPages)
}

export const settleSave = (locator: Locator, target: SaveTarget, result: SaveResult): void => {
  if (result.kind !== "saved") return
  for (const info of result.payloadPages) locator.addPayloadPage(info)
  for (const frozen of target.pages) {
    for (let i = 0; i < frozen.members.length; i++) {
      const element = frozen.members[i]!
      if (locator.pageOf.get(element.id) === frozen.page) locator.setRefs(element.id, frozen.refs[i]!)
    }
  }
  for (const id of target.removed) {
    if (!locator.pageOf.has(id)) {
      locator.setRefs(id, null)
      locator.texts.delete(id)
    }
  }
}

export const planCompaction = (locator: Locator): CompactPlan | null => {
  const candidates = Array.from(locator.payloadPages.values())
    .filter((info) => info.live < info.bytes * pageLimits.compactBelow)
    .sort((a, b) => a.live / a.bytes - b.live / b.bytes)
  const from: Array<number> = []
  const entries: Array<PayloadEntry> = []
  let bytes = 0
  for (const info of candidates) {
    if (from.length >= pageLimits.compactPages) break
    if (bytes + info.live > pageLimits.pageBytes - 64) continue
    from.push(info.page)
    bytes += info.live
    for (const entry of info.entries) {
      const key = refKey(entry)
      if ((locator.refCount.get(key) ?? 0) > 0 && locator.payloadPageOf.get(key) === info.page) entries.push(entry)
    }
  }
  if (from.length === 0) return null
  return { from, into: locator.nextPayloadPage++, entries }
}

export const writeCompaction = (
  ctx: WriteContext,
  plan: CompactPlan,
  done: (result: SaveResult) => void
): () => void => {
  const { project, incarnation } = ctx.head
  const payloadPages: Array<PayloadPageInfo> = []
  return runSave(ctx, (run) => {
    const store = run.tx.objectStore(stores.payloads)
    const sources = new Map<number, PayloadRecord>()
    let loaded = 0
    const tasks: Array<Task> = []
    for (const page of plan.from) {
      tasks.push(() => {
        const request = store.get([project, incarnation, page])
        request.addEventListener("success", () => {
          const record = request.result as PayloadRecord | undefined
          if (record !== undefined) sources.set(page, record)
          loaded++
          if (loaded === plan.from.length) {
            const owner = new Map<string, number>()
            for (const [page, record] of sources) for (const entry of record.entries) owner.set(refKey(entry), page)
            let size = 0
            for (const entry of plan.entries) size += Math.ceil(entry.length / 8) * 8
            const data = new Uint8Array(size)
            const written: Array<PayloadEntry> = []
            let at = 0
            for (const entry of plan.entries) {
              const source = sources.get(owner.get(refKey(entry)) ?? -1)
              if (source === undefined) continue
              const stored = source.entries.find((e) => refKey(e) === refKey(entry))
              if (stored === undefined) continue
              data.set(new Uint8Array(source.data, stored.offset, stored.length), at)
              written.push({ ...entry, offset: at, length: stored.length })
              at += Math.ceil(stored.length / 8) * 8
            }
            if (written.length > 0) {
              const version = freshStamp()
              const bytes = written.reduce((n, entry) => n + entry.length, 0)
              store.put({
                project,
                incarnation,
                page: plan.into,
                format: 1,
                version,
                data: data.buffer.slice(0, at),
                entries: written,
                liveBytes: bytes
              } satisfies PayloadRecord)
              payloadPages.push({ page: plan.into, version, entries: written, bytes, live: 0 })
              run.keys.push({ kind: "payload", page: plan.into, version, bytes: at, deleted: false })
            }
            for (const page of plan.from) {
              store.delete([project, incarnation, page])
              run.keys.push({ kind: "payload", page, version: 0, bytes: 0, deleted: true })
            }
          }
        })
        return request
      })
    }
    return tasks
  }, [], true, done, payloadPages)
}

export const settleCompaction = (locator: Locator, plan: CompactPlan, result: SaveResult): void => {
  if (result.kind !== "saved") return
  for (const page of plan.from) locator.dropPayloadPage(page)
  for (const info of result.payloadPages) locator.addPayloadPage(info)
}
