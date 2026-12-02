import { shapeRect } from "../domain/geometry.ts"
import type { Element, ElementChange, Id } from "../domain/model.ts"
import { cleanName, defaultName, hasNameError, NamePass, nameIssues, nextFreeName, sanitizeName, type TakenNames } from "../domain/names.ts"
import { readingOrder } from "../domain/reading.ts"
import { type Command, type CommandContext, invalid, planned, UNCHANGED } from "./commands.ts"

const holdersOf = (context: CommandContext, name: string): ReadonlyArray<Id> => {
  const holders = context.indexes.names.get(name)
  return holders === undefined ? [] : typeof holders === "string" ? [holders] : [...holders]
}

export const takenBesides = (context: CommandContext, own: ReadonlySet<Id>): TakenNames => ({
  has: (name) => {
    const holders = context.indexes.names.get(name)
    if (holders === undefined) return false
    if (typeof holders === "string") return !own.has(holders)
    for (const id of holders) if (!own.has(id)) return true
    return false
  }
})

export const rename = (id: Id, raw: string): Command => (context) => {
  const before = context.document.byId.get(id)
  if (before === undefined) return invalid({ kind: "missing", id })
  const name = cleanName(raw)
  if (name === "" || name === before.name) return UNCHANGED
  return planned({ changeSet: { label: "Rename", elements: [{ kind: "update", before, after: { ...before, name } }] } })
}

export const readingIds = (context: CommandContext, ids: ReadonlyArray<Id>): Array<Id> => {
  const byId = context.document.byId
  return readingOrder(ids.map((id) => ({ id, box: shapeRect(byId.get(id)!) })))
}

export const renameEach = (ids: ReadonlyArray<Id>, raw: string): Command => (context) => {
  const base = cleanName(raw)
  if (base === "" || ids.length === 0) return UNCHANGED
  if (ids.length === 1) return rename(ids[0]!, base)(context)
  const byId = context.document.byId
  for (const id of ids) if (!byId.has(id)) return invalid({ kind: "missing", id })
  const pass = new NamePass(takenBesides(context, new Set(ids)))
  const first = `${base}_1`
  const elements: Array<ElementChange> = []
  for (const id of readingIds(context, ids)) {
    const before = byId.get(id)!
    const name = pass.take(first)
    if (name !== before.name) elements.push({ kind: "update", before, after: { ...before, name } })
  }
  if (elements.length === 0) return UNCHANGED
  return planned({ changeSet: { label: "Rename", elements } })
}

export const assignNames = (pairs: ReadonlyArray<{ readonly id: Id; readonly name: string }>, label: string): Command => (context) => {
  const byId = context.document.byId
  const elements: Array<ElementChange> = []
  for (const pair of pairs) {
    const before = byId.get(pair.id)
    if (before === undefined) return invalid({ kind: "missing", id: pair.id })
    const name = cleanName(pair.name)
    if (name === "" || name === before.name) continue
    elements.push({ kind: "update", before, after: { ...before, name } })
  }
  if (elements.length === 0) return UNCHANGED
  return planned({ changeSet: { label, elements } })
}

const lowestHolder = (context: CommandContext, name: string, cache: Map<string, Id>): Id => {
  const hit = cache.get(name)
  if (hit !== undefined) return hit
  const rank = context.document.rank
  let best: Id | null = null
  let low = Infinity
  for (const id of holdersOf(context, name)) {
    const at = rank.get(id) ?? Infinity
    if (at < low) {
      low = at
      best = id
    }
  }
  cache.set(name, best!)
  return best!
}

export const fixedName = (element: Element): string => sanitizeName(element.name, defaultName(element.type))

export const fixNames = (ids: ReadonlyArray<Id> | null): Command => (context) => {
  const indexes = context.indexes
  const withIssues = indexes.withIssues
  const rank = context.document.rank
  const byId = context.document.byId
  const targets: Array<Id> = []
  if (ids === null) for (const id of withIssues) targets.push(id)
  else for (const id of ids) if (withIssues.has(id)) targets.push(id)
  if (targets.length === 0) return UNCHANGED
  targets.sort((a, b) => rank.get(a)! - rank.get(b)!)
  const pass = new NamePass(indexes.names)
  const lowest = new Map<string, Id>()
  const keys = indexes.keyRows
  const elements: Array<ElementChange> = []
  for (const id of targets) {
    const before = byId.get(id)
    if (before === undefined) continue
    const name = before.name
    if (name !== "" && keys.has(name)) continue
    const next = hasNameError(nameIssues(name))
      ? pass.take(fixedName(before))
      : lowestHolder(context, name, lowest) === id
      ? null
      : pass.take(name)
    if (next !== null && next !== name) elements.push({ kind: "update", before, after: { ...before, name: next } })
  }
  if (elements.length === 0) return UNCHANGED
  return planned({ changeSet: { label: "Fix names", elements } })
}

export const suggestName = (context: CommandContext, id: Id, draft: string | null): string | null => {
  const element = context.document.byId.get(id)
  if (element === undefined) return null
  const name = draft === null ? element.name : cleanName(draft)
  const taken = takenBesides(context, new Set([id]))
  const own = nameIssues(name)
  if (!hasNameError(own) && (name === "" || !taken.has(name))) return null
  const base = hasNameError(own) ? sanitizeName(name, defaultName(element.type)) : name
  return nextFreeName(base, taken)
}

export const applySuggestion = (id: Id, draft: string | null): Command => (context) => {
  const next = suggestName(context, id, draft)
  return next === null ? UNCHANGED : rename(id, next)(context)
}
