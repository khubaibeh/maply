import type { ElementType, NameIssue } from "./model.ts"

export const namePrefix: Record<ElementType, string> = {
  rect: "rect",
  circle: "circle",
  path: "path",
  text: "txt",
  image: "img"
}

export const nameLimit = 256

export const reservedPrefix = "mappd-"

export type IssueLevel = "error" | "note"

const levels: Record<NameIssue, IssueLevel> = {
  empty: "error",
  spaces: "error",
  duplicate: "error",
  reserved: "error",
  "starts-with-number": "note",
  "starts-with-hyphen": "note",
  "invalid-symbols": "note"
}

export const issueLevel = (issue: NameIssue): IssueLevel => levels[issue]

export const hasNameError = (issues: ReadonlyArray<NameIssue>): boolean => {
  for (let i = 0; i < issues.length; i++) if (levels[issues[i]!] === "error") return true
  return false
}

export const errorsOf = (issues: ReadonlyArray<NameIssue>): ReadonlyArray<NameIssue> =>
  hasNameError(issues) ? issues.filter((issue) => levels[issue] === "error") : none

const none: ReadonlyArray<NameIssue> = []
const cache = new Map<string, ReadonlyArray<NameIssue>>()

const compute = (name: string): ReadonlyArray<NameIssue> => {
  if (name === "") return ["empty"]
  const issues: Array<NameIssue> = []
  if (/\s/.test(name)) issues.push("spaces")
  if (name.startsWith(reservedPrefix)) issues.push("reserved")
  if (/^[0-9]/.test(name)) issues.push("starts-with-number")
  if (name.startsWith("-")) issues.push("starts-with-hyphen")
  if (/[^A-Za-z0-9_\-\s]/.test(name)) issues.push("invalid-symbols")
  return issues.length === 0 ? none : issues
}

const plain = (name: string): boolean => {
  if (name === "") return false
  const first = name.charCodeAt(0)
  if ((first >= 48 && first <= 57) || first === 45) return false
  if (first === 109 && name.startsWith(reservedPrefix)) return false
  for (let i = 0; i < name.length; i++) {
    const c = name.charCodeAt(i)
    if (
      !((c >= 97 && c <= 122) || (c >= 65 && c <= 90) || (c >= 48 && c <= 57) || c === 95 || c === 45)
    ) return false
  }
  return true
}

export const nameIssues = (name: string): ReadonlyArray<NameIssue> => {
  if (plain(name)) return none
  const hit = cache.get(name)
  if (hit !== undefined) return hit
  const issues = compute(name)
  if (cache.size > 100_000) cache.clear()
  cache.set(name, issues)
  return issues
}

export const isSafeName = (name: string): boolean => nameIssues(name).length === 0

export const withDuplicate = (issues: ReadonlyArray<NameIssue>): ReadonlyArray<NameIssue> => [...issues, "duplicate"]

const controls = /[\u0000-\u001f\u007f-\u009f]/g

const cut = (text: string, limit: number): string => {
  if (text.length <= limit) return text
  const code = text.charCodeAt(limit - 1)
  return text.slice(0, code >= 0xd800 && code <= 0xdbff ? limit - 1 : limit)
}

export const cleanName = (raw: string): string => {
  const kept = raw.replace(controls, "").trim()
  return kept.length <= nameLimit ? kept : cut(kept, nameLimit).trimEnd()
}

export const sanitizeName = (raw: string, fallback: string): string => {
  let name = cleanName(raw).normalize("NFKD").replace(/\p{M}+/gu, "")
  name = name.replace(/[^A-Za-z0-9_-]+/g, "-").replace(/^-+|-+$/g, "")
  if (/^[0-9]/.test(name) || name.startsWith(reservedPrefix)) name = `_${name}`
  name = cut(name, nameLimit)
  return name === "" ? fallback : name
}

export const nameStem = (name: string): string => {
  const match = /^(.*?)_\d+$/.exec(name)
  const stem = match === null ? name : match[1]!
  return stem === "" ? name : stem
}

export interface TakenNames {
  has(name: string): boolean
}

export const nextFreeName = (base: string, taken: TakenNames, counters?: Map<string, number>): string => {
  if (!taken.has(base)) return base
  const stem = cut(nameStem(base), nameLimit - 8)
  let n = counters?.get(stem) ?? 1
  while (taken.has(`${stem}_${n}`)) n++
  counters?.set(stem, n + 1)
  return `${stem}_${n}`
}

export const defaultName = (type: ElementType): string => `${namePrefix[type]}_1`

export class NamePass implements TakenNames {
  private readonly base: TakenNames
  private readonly added = new Set<string>()
  private readonly counters = new Map<string, number>()

  constructor(base: TakenNames) {
    this.base = base
  }

  has(name: string): boolean {
    return this.added.has(name) || this.base.has(name)
  }

  take(base: string): string {
    const name = nextFreeName(base, this, this.counters)
    this.added.add(name)
    return name
  }

  hold(name: string): void {
    this.added.add(name)
  }
}
