import type { ElementType, NameIssue } from "./model.ts"

export const namePrefix: Record<ElementType, string> = {
  rect: "rect",
  circle: "circle",
  path: "path",
  text: "txt",
  image: "img"
}

const none: ReadonlyArray<NameIssue> = []
const cache = new Map<string, ReadonlyArray<NameIssue>>()

const compute = (name: string): ReadonlyArray<NameIssue> => {
  if (name === "") return ["empty"]
  const issues: Array<NameIssue> = []
  if (/\s/.test(name)) issues.push("spaces")
  if (/^[0-9]/.test(name)) issues.push("starts-with-number")
  if (name.startsWith("-")) issues.push("starts-with-hyphen")
  if (/[^A-Za-z0-9_\-\s]/.test(name)) issues.push("invalid-symbols")
  return issues.length === 0 ? none : issues
}

const plain = (name: string): boolean => {
  if (name === "") return false
  const first = name.charCodeAt(0)
  if ((first >= 48 && first <= 57) || first === 45) return false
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

export const withDuplicate = (issues: ReadonlyArray<NameIssue>): ReadonlyArray<NameIssue> => [...issues, "duplicate"]
