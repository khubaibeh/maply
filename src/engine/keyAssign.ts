import type { Id, NameGrid } from "../domain/model.ts"
import { cleanName, hasNameError, nameIssues } from "../domain/names.ts"
import type { CommandContext } from "./commands.ts"
import type { IndexCore } from "./indexes/indexCore.ts"
import { readingIds, takenBesides } from "./nameEdits.ts"

export interface KeyList {
  readonly keys: ReadonlyArray<string>
  readonly lower: ReadonlyArray<string>
}

export const isFreeKey = (core: IndexCore, key: string): boolean =>
  key !== "" && core.rowStatus(key) === "missing" && !hasNameError(nameIssues(key))

export class FreeKeys {
  private cached: { readonly grid: NameGrid; readonly core: IndexCore; readonly bind: number; readonly list: KeyList } | null = null

  list(grid: NameGrid, core: IndexCore): KeyList {
    const hit = this.cached
    if (hit !== null && hit.grid === grid && hit.core === core && hit.bind === core.bindRevision) return hit.list
    const list = freeKeysIn(grid, core, null, 0)
    this.cached = { grid, core, bind: core.bindRevision, list }
    return list
  }
}

export const freeKeysIn = (grid: NameGrid, core: IndexCore, order: Int32Array | null, start: number): KeyList => {
  const rows = grid.rows
  const count = order === null ? rows.length : order.length
  const seen = new Set<string>()
  const keys: Array<string> = []
  const lower: Array<string> = []
  for (let i = Math.max(0, start); i < count; i++) {
    const key = rows[order === null ? i : order[i]!]![0] ?? ""
    if (seen.has(key) || !isFreeKey(core, key)) continue
    seen.add(key)
    keys.push(key)
    lower.push(key.toLowerCase())
  }
  return { keys, lower }
}

interface Ranked {
  readonly score: number
  readonly length: number
  readonly at: number
}

const before = (a: Ranked, b: Ranked): boolean =>
  a.score !== b.score ? a.score < b.score : a.length !== b.length ? a.length < b.length : a.at < b.at

export const rankKeys = (list: KeyList, draft: string, taken: (key: string) => boolean, limit: number): Array<string> => {
  const query = cleanName(draft).toLowerCase()
  const top: Array<Ranked> = []
  const { keys, lower } = list
  for (let at = 0; at < keys.length; at++) {
    const text = lower[at]!
    const score = query === "" ? 2 : text === query ? 0 : text.startsWith(query) ? 1 : text.includes(query) ? 2 : -1
    if (score < 0) continue
    const item: Ranked = { score, length: query === "" ? 0 : text.length, at }
    if (top.length === limit && !before(item, top[limit - 1]!)) continue
    if (taken(keys[at]!)) continue
    let spot = top.length
    while (spot > 0 && before(item, top[spot - 1]!)) spot--
    top.splice(spot, 0, item)
    if (top.length > limit) top.pop()
  }
  return top.map((item) => keys[item.at]!)
}

export interface KeyPlan {
  readonly pairs: ReadonlyArray<{ readonly id: Id; readonly name: string }>
  readonly shapes: number
  readonly skipped: number
  readonly left: number
  readonly keys: number
}

export const emptyPlan: KeyPlan = { pairs: [], shapes: 0, skipped: 0, left: 0, keys: 0 }

export const planKeys = (context: CommandContext, ids: ReadonlyArray<Id>, list: KeyList): KeyPlan => {
  const byId = context.document.byId
  const bindable = ids.filter((id) => byId.get(id)?.bindable === true)
  const taken = takenBesides(context, new Set(bindable))
  const usable = list.keys.filter((key) => !taken.has(key))
  const ordered = readingIds(context, bindable)
  const pairs: Array<{ readonly id: Id; readonly name: string }> = []
  for (let i = 0; i < ordered.length && i < usable.length; i++) pairs.push({ id: ordered[i]!, name: usable[i]! })
  return {
    pairs,
    shapes: bindable.length,
    skipped: ids.length - bindable.length,
    left: Math.max(0, ordered.length - usable.length),
    keys: usable.length
  }
}
