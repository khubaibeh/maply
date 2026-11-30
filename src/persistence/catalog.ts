import { Effect } from "effect"
import { transact, transactWrite } from "./reads.ts"
import { type HeadRecord, type MetaRecord, projectRange, type ProjectId, stores } from "./format/records.ts"

export interface ProjectSummary {
  readonly project: ProjectId
  readonly name: string
  readonly savedAt: number
  readonly count: number | null
}

export const listProjects = (db: IDBDatabase) =>
  transact<ReadonlyArray<ProjectSummary>>(db, [stores.meta], (tx, set) => {
    const request = tx.objectStore(stores.meta).getAll()
    request.onsuccess = () =>
      set((request.result as Array<MetaRecord>).map((meta) => ({
        project: meta.project,
        name: meta.name,
        savedAt: meta.savedAt,
        count: meta.count ?? null
      })))
  })

export const renameProject = (db: IDBDatabase, projectId: ProjectId, name: string) =>
  transactWrite(db, [stores.meta], (tx) => {
    const store = tx.objectStore(stores.meta)
    const request = store.get(projectId)
    const result = { found: false }
    request.onsuccess = () => {
      const meta = request.result as MetaRecord | undefined
      if (meta === undefined) return
      result.found = true
      store.put({ ...meta, name } satisfies MetaRecord)
    }
    return result
  }).pipe(Effect.map((result) => result.found))

export const deleteProject = (db: IDBDatabase, projectId: ProjectId) =>
  transactWrite(
    db,
    [stores.heads, stores.meta, stores.pages, stores.payloads, stores.slots, stores.grid],
    (tx) => {
      const request = tx.objectStore(stores.heads).get(projectId)
      request.onsuccess = () => {
        const head = request.result as HeadRecord | undefined
        tx.objectStore(stores.heads).delete(projectId)
        tx.objectStore(stores.meta).delete(projectId)
        if (head === undefined) return
        const range = projectRange(projectId, head.incarnation)
        for (const store of [stores.pages, stores.payloads, stores.slots, stores.grid]) {
          tx.objectStore(store).delete(range)
        }
      }
    }
  )
