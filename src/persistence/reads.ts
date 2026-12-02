import { type GridNotice, normalizeGrid } from "../domain/grid.ts"
import { Data, Effect } from "effect"
import type { Element, Id, View } from "../domain/model.ts"
import { seenStamp, stampPath } from "../domain/path/path.ts"
import { repairModes } from "../domain/path/pathRepair.ts"
import { defaultCanvas, type LoadedProject } from "../engine/document.ts"
import { type Corrupt, decodePage, decodePayload, type Payload, type PayloadRef, refKey } from "./format/codec.ts"
import { Locator } from "./format/locator.ts"
import {
  type GridRecord,
  type HeadRecord,
  type MetaRecord,
  type PageRecord,
  type PayloadRecord,
  projectRange,
  type ProjectId,
  type SlotKey,
  type SlotRecord,
  storeLimits,
  stores
} from "./format/records.ts"

export const storageProblems = ["io", "busy", "corrupt", "install-rejected", "not-owner", "fenced", "unsaved", "not-created"] as const

export type StorageProblem = typeof storageProblems[number]

export class StorageError extends Data.TaggedError("StorageError")<{
  readonly reason: StorageProblem
  readonly detail: string
}> {}

export interface Snapshot {
  readonly kind: "snapshot"
  readonly at: HeadRecord
  readonly project: LoadedProject
  readonly view: View | null
  readonly locator: Locator
  readonly stored: ReadonlyArray<Element>
  readonly repairs: ReadonlyArray<Id>
  readonly repaired: number
  readonly gridNotices: ReadonlyArray<GridNotice>
}

export const repairElement = (element: Element): { readonly element: Element; readonly repaired: number } => {
  if (element.type !== "path") return { element, repaired: 0 }
  const fixed = repairModes(element.path)
  return fixed.repaired === 0 ? { element, repaired: 0 } : { element: { ...element, path: stampPath(fixed.path) }, repaired: fixed.repaired }
}

const repairAll = (elements: ReadonlyArray<Element>) => {
  const repairs: Array<Id> = []
  let repaired = 0
  const out = elements.map((element) => {
    const fixed = repairElement(element)
    if (fixed.repaired === 0) return element
    repairs.push(element.id)
    repaired += fixed.repaired
    return fixed.element
  })
  return { elements: out, repairs, repaired }
}

export interface Removed {
  readonly kind: "removed"
}

export type Bridge =
  | { readonly kind: "bridge"; readonly at: HeadRecord; readonly keys: ReadonlyArray<SlotKey> }
  | { readonly kind: "gap" }
  | Removed

interface Start {
  readonly head: HeadRecord
  readonly meta: MetaRecord | undefined
  readonly grid: ReadonlyArray<GridRecord>
}

export const REMOVED: Removed = { kind: "removed" }

const failure = (error: unknown) => new StorageError({ reason: "io", detail: String(error) })

export const transact = <A>(
  db: IDBDatabase,
  names: ReadonlyArray<string>,
  body: (tx: IDBTransaction, set: (value: A) => void) => void
): Effect.Effect<A, StorageError> =>
  Effect.callback<A, StorageError>((resume) => {
    let tx: IDBTransaction
    try {
      tx = db.transaction(names as Array<string>, "readonly")
    } catch (error) {
      resume(Effect.fail(failure(error)))
      return
    }
    let value: { readonly a: A } | null = null
    tx.oncomplete = () =>
      resume(value === null ? Effect.fail(new StorageError({ reason: "io", detail: "no result" })) : Effect.succeed(value.a))
    tx.onabort = () => resume(Effect.fail(failure(tx.error ?? "aborted")))
    try {
      body(tx, (a) => {
        value = { a }
      })
    } catch (error) {
      tx.abort()
      resume(Effect.fail(failure(error)))
    }
    return Effect.sync(() => {
      try {
        if (value === null) tx.abort()
      } catch {
        return
      }
    })
  })

export const transactWrite = <A>(db: IDBDatabase, names: ReadonlyArray<string>, body: (tx: IDBTransaction) => A) =>
  Effect.callback<A, StorageError>((resume) => {
    let tx: IDBTransaction
    try {
      tx = db.transaction(names as Array<string>, "readwrite")
    } catch (error) {
      resume(Effect.fail(failure(error)))
      return
    }
    let value: A
    tx.oncomplete = () => resume(Effect.succeed(value))
    tx.onabort = () => resume(Effect.fail(failure(tx.error ?? "aborted")))
    value = body(tx)
  })

export const readStart = (db: IDBDatabase, project: ProjectId) =>
  transact<Start | null>(db, [stores.heads, stores.meta, stores.grid], (tx, set) => {
    const head = tx.objectStore(stores.heads).get(project)
    head.onsuccess = () => {
      const stored = head.result as HeadRecord | undefined
      if (stored === undefined) {
        set(null)
        return
      }
      const meta = tx.objectStore(stores.meta).get(project)
      meta.onsuccess = () => {
        const grid = tx.objectStore(stores.grid).getAll(projectRange(project, stored.incarnation))
        grid.onsuccess = () =>
          set({ head: stored, meta: meta.result as MetaRecord | undefined, grid: grid.result as Array<GridRecord> })
      }
    }
  })

export interface Batch<R> {
  readonly records: ReadonlyArray<R>
  readonly bytes: number
  readonly next: number | null
}

export const readBatch = <R extends PageRecord>(
  db: IDBDatabase,
  store: string,
  head: HeadRecord,
  from: number,
  count: number
) =>
  transact<Batch<R>>(db, [store], (tx, set) => {
    const request = tx.objectStore(store).getAll(projectRange(head.project, head.incarnation, from), count)
    request.onsuccess = () => {
      const records = request.result as Array<R>
      let bytes = 0
      for (const record of records) bytes += record.data.byteLength
      const last = records[records.length - 1]
      set({ records, bytes, next: records.length < count || last === undefined ? null : last.page + 1 })
    }
  })

export const readBridge = (db: IDBDatabase, since: HeadRecord) =>
  transact<Bridge>(db, [stores.heads, stores.slots], (tx, set) => {
    const head = tx.objectStore(stores.heads).get(since.project)
    head.onsuccess = () => {
      const stored = head.result as HeadRecord | undefined
      if (stored === undefined) return set(REMOVED)
      if (stored.incarnation !== since.incarnation || stored.seq - since.seq > storeLimits.slots) {
        return set({ kind: "gap" })
      }
      if (stored.seq === since.seq) return set({ kind: "bridge", at: stored, keys: [] })
      const range = IDBKeyRange.bound([since.project, since.incarnation, 0], [since.project, since.incarnation, Infinity])
      const slots = tx.objectStore(stores.slots).getAll(range)
      slots.onsuccess = () => {
        const bySeq = new Map<number, SlotRecord>()
        for (const slot of slots.result as Array<SlotRecord>) bySeq.set(slot.seq, slot)
        const keys: Array<SlotKey> = []
        let bytes = 0
        for (let seq = since.seq + 1; seq <= stored.seq; seq++) {
          const slot = bySeq.get(seq)
          if (slot === undefined || "reload" in slot) return set({ kind: "gap" })
          for (const key of slot.keys) {
            keys.push(key)
            bytes += key.bytes
          }
        }
        if (keys.length > storeLimits.bridgeKeys * 4 || bytes > storeLimits.payloadBytes) return set({ kind: "gap" })
        set({ kind: "bridge", at: stored, keys })
      }
    }
  })

export interface Overlay {
  readonly pages: ReadonlyMap<number, PageRecord | null>
  readonly payloads: ReadonlyMap<number, PayloadRecord | null>
  readonly grid: boolean
}

export const readOverlay = (db: IDBDatabase, head: HeadRecord, keys: ReadonlyArray<SlotKey>) =>
  transact<Overlay>(db, [stores.pages, stores.payloads], (tx, set) => {
    const pages = new Map<number, PageRecord | null>()
    const payloads = new Map<number, PayloadRecord | null>()
    let grid = false
    let waiting = 0
    let issued = false
    const finish = () => {
      if (issued && waiting === 0) set({ pages, payloads, grid })
    }
    const fetch = (store: string, page: number, into: Map<number, PageRecord | null>) => {
      if (into.has(page)) return
      into.set(page, null)
      waiting++
      const request = tx.objectStore(store).get([head.project, head.incarnation, page])
      request.onsuccess = () => {
        into.set(page, (request.result as PageRecord | undefined) ?? null)
        waiting--
        finish()
      }
    }
    for (const key of keys) {
      if (key.kind === "page") fetch(stores.pages, key.page, pages)
      else if (key.kind === "payload") fetch(stores.payloads, key.page, payloads as Map<number, PageRecord | null>)
      else grid = true
    }
    issued = true
    finish()
  })

export class Staging {
  readonly pages = new Map<number, PageRecord>()
  readonly payloads = new Map<number, PayloadRecord>()

  addPages(records: ReadonlyArray<PageRecord>): void {
    for (const record of records) this.pages.set(record.page, record)
  }

  addPayloads(records: ReadonlyArray<PayloadRecord>): void {
    for (const record of records) this.payloads.set(record.page, record)
  }

  overlay(overlay: Overlay): void {
    for (const [page, record] of overlay.pages) {
      if (record === null) this.pages.delete(page)
      else this.pages.set(page, record)
    }
    for (const [page, record] of overlay.payloads) {
      if (record === null) this.payloads.delete(page)
      else this.payloads.set(page, record as PayloadRecord)
    }
  }

  build(head: HeadRecord, meta: MetaRecord | undefined, grid: ReadonlyArray<GridRecord>): Snapshot | Corrupt {
    const chunks = new Map<string, Payload>()
    const locator = new Locator()
    for (const record of this.payloads.values()) {
      if (record.format !== 1 || !(record.version > 0)) return { kind: "corrupt", page: -record.page, reason: "version" }
      const corrupt = decodePayload(-record.page, record.data, record.entries, chunks)
      if (corrupt !== null) return corrupt
      seenStamp(record.version)
    }
    for (const record of this.payloads.values()) {
      const bytes = record.entries.reduce((n, entry) => n + entry.length, 0)
      locator.addPayloadPage({ page: record.page, version: record.version, entries: record.entries, bytes, live: 0 })
    }
    const lookup = { payload: (ref: PayloadRef) => chunks.get(refKey(ref)) ?? null }
    const elements: Array<Element> = []
    const refs = new Map<Id, Array<string>>()
    let maxPage = 0
    for (const record of this.pages.values()) {
      if (record.format !== 1 || !(record.version > 0)) return { kind: "corrupt", page: record.page, reason: "version" }
      const decoded = decodePage(record.page, record.data, lookup)
      if (decoded.kind === "corrupt") return decoded
      seenStamp(record.version)
      if (record.page > maxPage) maxPage = record.page
      const members = new Set<Id>()
      locator.members.set(record.page, members)
      for (const element of decoded.elements) {
        if (locator.pageOf.has(element.id)) return { kind: "corrupt", page: record.page, reason: "ref" }
        locator.pageOf.set(element.id, record.page)
        members.add(element.id)
        elements.push(element)
      }
      for (const ref of decoded.refs) {
        const key = refKey(ref)
        const list = refs.get(ref.element)
        if (list === undefined) refs.set(ref.element, [key])
        else list.push(key)
        if (ref.chunk === 0) {
          const text = chunks.get(key)
          if (typeof text === "string") locator.texts.set(ref.element, { text, version: ref.version })
        }
      }
    }
    for (const [id, keys] of refs) locator.setRefs(id, keys)
    let maxPayload = 0
    for (const page of this.payloads.keys()) if (page > maxPayload) maxPayload = page
    locator.nextPage = Math.max(head.nextPage, maxPage + 1)
    locator.nextPayloadPage = Math.max(head.nextPayloadPage, maxPayload + 1)
    const blocks = grid.slice().sort((a, b) => a.block - b.block).slice(0, meta?.blocks ?? grid.length)
    const rows: Array<ReadonlyArray<string>> = []
    for (const block of blocks) for (const row of block.rows) rows.push(row)
    const normal = normalizeGrid({ headers: meta?.headers ?? ["name"], rows })
    const fixed = repairAll(elements)
    return {
      kind: "snapshot",
      at: head,
      project: {
        name: meta?.name ?? "Untitled",
        canvas: meta?.canvas ?? defaultCanvas,
        grid: normal.grid,
        elements: fixed.elements
      },
      view: meta?.view ?? null,
      locator,
      stored: elements,
      repairs: fixed.repairs,
      repaired: fixed.repaired,
      gridNotices: normal.notices
    }
  }
}

const snapshotAttempts = 20

const batchCount = (average: number): number =>
  Math.max(1, Math.min(storeLimits.readRecords, Math.floor(storeLimits.readBytes / Math.max(average, 1024))))

const readAll = <R extends PageRecord>(db: IDBDatabase, store: string, head: HeadRecord, add: (records: ReadonlyArray<R>) => void) =>
  Effect.gen(function*() {
    let next: number | null = 0
    let average = 16_384
    while (next !== null) {
      const batch: Batch<R> = yield* readBatch<R>(db, store, head, next, batchCount(average))
      add(batch.records)
      if (batch.records.length > 0) average = batch.bytes / batch.records.length
      next = batch.next
    }
  })

export const readSnapshot = (
  db: IDBDatabase,
  project: ProjectId,
  quiet: Effect.Effect<void>
): Effect.Effect<Snapshot | Removed | Corrupt, StorageError> =>
  Effect.gen(function*() {
    for (let attempt = 0; attempt < snapshotAttempts; attempt++) {
      if (attempt > 0) yield* quiet
      const start = yield* readStart(db, project)
      if (start === null) return REMOVED
      const staging = new Staging()
      yield* Effect.all([
        readAll<PayloadRecord>(db, stores.payloads, start.head, (records) => staging.addPayloads(records)),
        readAll<PageRecord>(db, stores.pages, start.head, (records) => staging.addPages(records))
      ], { concurrency: 2, discard: true })
      let at = start.head
      let rounds = 0
      let gridChanged = false
      let settled = false
      while (rounds++ < 8) {
        const bridge = yield* readBridge(db, at)
        if (bridge.kind === "removed") return bridge
        if (bridge.kind === "gap") break
        if (bridge.keys.length === 0) {
          at = bridge.at
          settled = true
          break
        }
        const overlay = yield* readOverlay(db, bridge.at, bridge.keys)
        staging.overlay(overlay)
        if (overlay.grid || bridge.keys.some((key) => key.kind === "meta")) gridChanged = true
        at = bridge.at
      }
      if (!settled) continue
      if (gridChanged) {
        const fresh = yield* readStart(db, project)
        if (fresh === null) return REMOVED
        if (fresh.head.seq !== at.seq) continue
        return staging.build(at, fresh.meta, fresh.grid)
      }
      return staging.build(at, start.meta, start.grid)
    }
    return yield* Effect.fail(new StorageError({ reason: "busy", detail: "the snapshot kept moving" }))
  })
