import { Effect } from "effect"
import { type BlobRecord, type MetaRecord, stores } from "./format/records.ts"
import { StorageError, transact, transactWrite as write } from "./reads.ts"

const hex = (buffer: ArrayBuffer): string => {
  const bytes = new Uint8Array(buffer)
  let out = ""
  for (let i = 0; i < bytes.length; i++) out += bytes[i]!.toString(16).padStart(2, "0")
  return out
}

export const hashBytes = (bytes: ArrayBuffer) =>
  Effect.tryPromise({
    try: () => crypto.subtle.digest("SHA-256", bytes),
    catch: (error) => new StorageError({ reason: "io", detail: String(error) })
  }).pipe(Effect.map(hex))

export const putBlob = (db: IDBDatabase, bytes: ArrayBuffer, type: string, now: number) =>
  Effect.gen(function*() {
    const hash = yield* hashBytes(bytes)
    yield* write(db, [stores.blobs], (tx) => {
      const store = tx.objectStore(stores.blobs)
      const found = store.get(hash)
      found.onsuccess = () => {
        const record = found.result as BlobRecord | undefined
        store.put(record === undefined ? { hash, type, bytes, at: now } satisfies BlobRecord : { ...record, at: now })
      }
    })
    return hash
  })

export const getBlob = (db: IDBDatabase, hash: string) =>
  transact<BlobRecord | null>(db, [stores.blobs], (tx, set) => {
    const request = tx.objectStore(stores.blobs).get(hash)
    request.onsuccess = () => set((request.result as BlobRecord | undefined) ?? null)
  })

export const blobCollector = {
  graceMs: 600_000
} as const

export const collectBlobs = (db: IDBDatabase, live: ReadonlySet<string>, now: number) =>
  Effect.gen(function*() {
    const found = yield* transact<{ readonly keys: Array<string>; readonly metas: Array<MetaRecord> }>(
      db,
      [stores.blobs, stores.meta],
      (tx, set) => {
        const keys = tx.objectStore(stores.blobs).getAllKeys()
        const metas = tx.objectStore(stores.meta).getAll()
        metas.onsuccess = () => set({ keys: keys.result as Array<string>, metas: metas.result as Array<MetaRecord> })
      }
    )
    const referenced = new Set(live)
    for (const meta of found.metas) for (const asset of meta.assets) referenced.add(asset)
    const unused = found.keys.filter((key) => !referenced.has(key))
    if (unused.length === 0) return 0
    return yield* write(db, [stores.blobs], (tx) => {
      const store = tx.objectStore(stores.blobs)
      let removed = 0
      for (const key of unused) {
        const request = store.get(key)
        request.onsuccess = () => {
          const record = request.result as BlobRecord | undefined
          if (record !== undefined && now - record.at >= blobCollector.graceMs) {
            store.delete(key)
            removed++
          }
        }
      }
      return { get count() { return removed } }
    }).pipe(Effect.map((result) => result.count))
  })
