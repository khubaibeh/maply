import type { Element, Id, NameGrid } from "../domain/model.ts"
import type { RemotePatch } from "../engine/document.ts"
import { decodePage, decodePayload, type Payload, type PayloadRef, refKey } from "./format/codec.ts"
import { elementPayloads, type Locator } from "./format/locator.ts"
import { repairElement, transact } from "./reads.ts"
import {
  type GridRecord,
  type HeadRecord,
  type MetaRecord,
  type PageRecord,
  type PayloadRecord,
  projectRange,
  type SlotRecord,
  storeLimits,
  stores
} from "./format/records.ts"

export interface FollowBase {
  head: HeadRecord
  readonly members: Map<number, Set<Id>>
  readonly chunks: Map<string, Payload>
}

export type Changes =
  | { readonly kind: "removed" }
  | { readonly kind: "gap" }
  | { readonly kind: "current"; readonly at: HeadRecord }
  | {
    readonly kind: "changes"
    readonly at: HeadRecord
    readonly pages: ReadonlyMap<number, PageRecord | null>
    readonly payloads: ReadonlyMap<number, PayloadRecord | null>
    readonly meta: MetaRecord | null
    readonly grid: ReadonlyArray<GridRecord> | null
  }

export type Planned =
  | { readonly kind: "gap" }
  | {
    readonly kind: "patch"
    readonly at: HeadRecord
    readonly patch: RemotePatch
    readonly members: ReadonlyMap<number, Set<Id> | null>
    readonly chunks: ReadonlyMap<string, Payload>
    readonly work: number
  }

export const baseFrom = (head: HeadRecord, locator: Locator, elements: Iterable<Element>): FollowBase => {
  const members = new Map<number, Set<Id>>()
  for (const [page, ids] of locator.members) if (ids.size > 0) members.set(page, new Set(ids))
  const chunks = new Map<string, Payload>()
  const out: Array<readonly [PayloadRef, Payload]> = []
  const versionOf = (id: Id) => locator.texts.get(id)?.version ?? 0
  for (const element of elements) {
    if (element.type !== "path" && element.type !== "text") continue
    out.length = 0
    elementPayloads(element, versionOf, out)
    for (const [ref, payload] of out) chunks.set(refKey(ref), payload)
  }
  return { head, members, chunks }
}

export const readChanges = (db: IDBDatabase, since: HeadRecord) =>
  transact<Changes>(db, [stores.heads, stores.meta, stores.slots, stores.pages, stores.payloads, stores.grid], (tx, set) => {
    const headRequest = tx.objectStore(stores.heads).get(since.project)
    headRequest.onsuccess = () => {
      const head = headRequest.result as HeadRecord | undefined
      if (head === undefined) return set({ kind: "removed" })
      if (head.incarnation !== since.incarnation || head.seq - since.seq > storeLimits.slots || head.seq < since.seq) {
        return set({ kind: "gap" })
      }
      if (head.seq === since.seq) return set({ kind: "current", at: head })
      const range = IDBKeyRange.bound([since.project, since.incarnation, 0], [since.project, since.incarnation, Infinity])
      const slotRequest = tx.objectStore(stores.slots).getAll(range)
      slotRequest.onsuccess = () => {
        const bySeq = new Map<number, SlotRecord>()
        for (const slot of slotRequest.result as Array<SlotRecord>) bySeq.set(slot.seq, slot)
        const pageKeys = new Set<number>()
        const payloadKeys = new Set<number>()
        let meta = false
        let grid = false
        let bytes = 0
        for (let seq = since.seq + 1; seq <= head.seq; seq++) {
          const slot = bySeq.get(seq)
          if (slot === undefined || "reload" in slot) return set({ kind: "gap" })
          for (const key of slot.keys) {
            bytes += key.bytes
            if (key.kind === "page") pageKeys.add(key.page)
            else if (key.kind === "payload") payloadKeys.add(key.page)
            else if (key.kind === "grid") grid = true
            else meta = true
          }
        }
        const records = pageKeys.size + payloadKeys.size + (meta || grid ? 1 : 0)
        if (records > storeLimits.readRecords || bytes > storeLimits.readBytes) return set({ kind: "gap" })
        const pages = new Map<number, PageRecord | null>()
        const payloads = new Map<number, PayloadRecord | null>()
        let metaRecord: MetaRecord | null = null
        let gridRecords: ReadonlyArray<GridRecord> | null = null
        let waiting = 0
        let issued = false
        const finish = () => {
          if (issued && waiting === 0) {
            set({ kind: "changes", at: head, pages, payloads, meta: metaRecord, grid: gridRecords })
          }
        }
        const get = <R>(store: string, key: IDBValidKey, done: (value: R | undefined) => void) => {
          waiting++
          const request = tx.objectStore(store).get(key)
          request.onsuccess = () => {
            done(request.result as R | undefined)
            waiting--
            finish()
          }
        }
        for (const page of pageKeys) {
          get<PageRecord>(stores.pages, [head.project, head.incarnation, page], (value) => pages.set(page, value ?? null))
        }
        for (const page of payloadKeys) {
          get<PayloadRecord>(stores.payloads, [head.project, head.incarnation, page], (value) =>
            payloads.set(page, value ?? null))
        }
        if (meta || grid) {
          get<MetaRecord>(stores.meta, head.project, (value) => {
            metaRecord = value ?? null
          })
        }
        if (grid) {
          waiting++
          const request = tx.objectStore(stores.grid).getAll(projectRange(head.project, head.incarnation))
          request.onsuccess = () => {
            gridRecords = request.result as Array<GridRecord>
            waiting--
            finish()
          }
        }
        issued = true
        finish()
      }
    }
  })

const gridOf = (meta: MetaRecord, records: ReadonlyArray<GridRecord>): NameGrid => {
  const blocks = records.slice().sort((a, b) => a.block - b.block).slice(0, meta.blocks)
  const rows: Array<ReadonlyArray<string>> = []
  for (const block of blocks) for (const row of block.rows) rows.push(row)
  return { headers: meta.headers, rows }
}

export const planChanges = (base: FollowBase, changes: Extract<Changes, { kind: "changes" }>): Planned => {
  const chunks = new Map<string, Payload>()
  for (const record of changes.payloads.values()) {
    if (record === null) continue
    if (decodePayload(-record.page, record.data, record.entries, chunks) !== null) return { kind: "gap" }
  }
  const lookup = {
    payload: (ref: PayloadRef) => {
      const key = refKey(ref)
      return chunks.get(key) ?? base.chunks.get(key) ?? null
    }
  }
  const elements: Array<Element> = []
  const seen = new Set<Id>()
  const members = new Map<number, Set<Id> | null>()
  for (const [page, record] of changes.pages) {
    if (record === null) {
      members.set(page, null)
      continue
    }
    const decoded = decodePage(page, record.data, lookup)
    if (decoded.kind === "corrupt") return { kind: "gap" }
    const ids = new Set<Id>()
    for (const element of decoded.elements) {
      ids.add(element.id)
      seen.add(element.id)
      elements.push(repairElement(element).element)
    }
    members.set(page, ids)
  }
  const removed: Array<Id> = []
  for (const page of changes.pages.keys()) {
    const old = base.members.get(page)
    if (old === undefined) continue
    for (const id of old) if (!seen.has(id)) removed.push(id)
  }
  const patch: { -readonly [K in keyof RemotePatch]: RemotePatch[K] } = { elements, removed }
  if (changes.meta !== null) {
    patch.name = changes.meta.name
    patch.canvas = changes.meta.canvas
    if (changes.grid !== null) patch.grid = gridOf(changes.meta, changes.grid)
  }
  return { kind: "patch", at: changes.at, patch, members, chunks, work: elements.length + removed.length }
}

export const settlePlan = (base: FollowBase, plan: Extract<Planned, { kind: "patch" }>): void => {
  for (const [page, ids] of plan.members) {
    if (ids === null) base.members.delete(page)
    else base.members.set(page, ids)
  }
  for (const [key, payload] of plan.chunks) base.chunks.set(key, payload)
  base.head = plan.at
}
