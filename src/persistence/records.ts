import type { CanvasFrame, Id } from "../domain/model.ts"
import type { View } from "../engine/session.ts"
import type { PayloadEntry } from "./codec.ts"

export type ProjectId = string

export interface Head {
  readonly project: ProjectId
  readonly incarnation: string
  readonly epoch: number
  readonly seq: number
}

export interface HeadRecord extends Head {
  readonly nextPage: number
  readonly nextPayloadPage: number
}

export interface MetaRecord {
  readonly project: ProjectId
  readonly name: string
  readonly canvas: CanvasFrame
  readonly headers: ReadonlyArray<string>
  readonly blocks: number
  readonly view: View
  readonly assets: ReadonlyArray<string>
  readonly savedAt: number
  readonly count?: number
}

export interface PageRecord {
  readonly project: ProjectId
  readonly incarnation: string
  readonly page: number
  readonly format: 1
  readonly version: number
  readonly data: ArrayBuffer
}

export interface PayloadRecord extends PageRecord {
  readonly entries: ReadonlyArray<PayloadEntry>
  readonly liveBytes: number
}

export interface GridRecord {
  readonly project: ProjectId
  readonly incarnation: string
  readonly block: number
  readonly rows: ReadonlyArray<ReadonlyArray<string>>
}

export type SlotKey =
  | { readonly kind: "page"; readonly page: number; readonly version: number; readonly bytes: number; readonly deleted: boolean }
  | { readonly kind: "payload"; readonly page: number; readonly version: number; readonly bytes: number; readonly deleted: boolean }
  | { readonly kind: "grid"; readonly block: number; readonly bytes: number; readonly deleted: boolean }
  | { readonly kind: "meta"; readonly bytes: number }

export type SlotRecord =
  | {
    readonly project: ProjectId
    readonly incarnation: string
    readonly slot: number
    readonly seq: number
    readonly bytes: number
    readonly keys: ReadonlyArray<SlotKey>
    readonly removed: ReadonlyArray<Id>
    readonly maintenance: boolean
  }
  | {
    readonly project: ProjectId
    readonly incarnation: string
    readonly slot: number
    readonly seq: number
    readonly reload: true
  }

export interface BlobRecord {
  readonly hash: string
  readonly type: string
  readonly bytes: ArrayBuffer
  readonly at: number
}

export const storeLimits = {
  slots: 256,
  slotBytes: 65_536,
  readRecords: 1000,
  readBytes: 262_144,
  bridgeKeys: 1000,
  bridgeBytes: 262_144,
  gridRows: 256,
  payloadBytes: 33_554_432
} as const

export const stores = {
  heads: "heads",
  meta: "meta",
  pages: "pages",
  payloads: "payloads",
  slots: "slots",
  grid: "grid",
  blobs: "blobs"
} as const

export const saveStores = [stores.heads, stores.meta, stores.pages, stores.payloads, stores.slots, stores.grid]

export const databaseVersion = 2

export const upgrade = (db: IDBDatabase): void => {
  const names = db.objectStoreNames
  if (!names.contains(stores.heads)) db.createObjectStore(stores.heads, { keyPath: "project" })
  if (!names.contains(stores.meta)) db.createObjectStore(stores.meta, { keyPath: "project" })
  if (!names.contains(stores.pages)) db.createObjectStore(stores.pages, { keyPath: ["project", "incarnation", "page"] })
  if (!names.contains(stores.payloads)) {
    db.createObjectStore(stores.payloads, { keyPath: ["project", "incarnation", "page"] })
  }
  if (!names.contains(stores.slots)) db.createObjectStore(stores.slots, { keyPath: ["project", "incarnation", "slot"] })
  if (!names.contains(stores.grid)) db.createObjectStore(stores.grid, { keyPath: ["project", "incarnation", "block"] })
  if (!names.contains(stores.blobs)) db.createObjectStore(stores.blobs, { keyPath: "hash" })
}

export const projectRange = (project: ProjectId, incarnation: string, from = 0): IDBKeyRange =>
  IDBKeyRange.bound([project, incarnation, from], [project, incarnation, Infinity])

export const keyBytes = (key: SlotKey): number => key.kind === "meta" ? 24 : 48

export const openDatabase = (
  factory: IDBFactory,
  name: string,
  done: (result: IDBDatabase | Error) => void,
  blocked: (waiting: boolean) => void = () => {}
): () => void => {
  let settled = false
  let waiting = false
  const finish = () => {
    settled = true
    if (waiting) blocked(false)
    waiting = false
  }
  const request = factory.open(name, databaseVersion)
  request.onupgradeneeded = () => upgrade(request.result)
  request.onsuccess = () => {
    if (settled) return request.result.close()
    finish()
    done(request.result)
  }
  request.onerror = () => {
    if (settled) return
    finish()
    done(request.error ?? new Error("open failed"))
  }
  request.onblocked = () => {
    if (settled || waiting) return
    waiting = true
    blocked(true)
  }
  return () => {
    if (!settled) finish()
  }
}
