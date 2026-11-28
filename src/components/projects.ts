export const untitled = "Untitled"

export const untitledName = (names: ReadonlyArray<string>): string => {
  const taken = new Set(names.map((name) => name.trim()))
  if (!taken.has(untitled)) return untitled
  let n = 2
  while (taken.has(`${untitled} ${n}`)) n++
  return `${untitled} ${n}`
}

export interface ProjectRow {
  readonly project: string
  readonly name: string
  readonly savedAt: number
  readonly count: number | null
  readonly current: boolean
}

export const withLiveName = (
  rows: ReadonlyArray<ProjectRow>,
  current: { readonly project: string; readonly name: string } | null
): ReadonlyArray<ProjectRow> =>
  current === null
    ? rows
    : rows.map((row) => row.project === current.project && row.name !== current.name ? { ...row, name: current.name } : row)

export const matchProjects = (rows: ReadonlyArray<ProjectRow>, search: string): ReadonlyArray<ProjectRow> => {
  const needle = search.trim().toLowerCase()
  return needle === "" ? rows : rows.filter((row) => row.name.toLowerCase().includes(needle))
}

export const projectCount = (shown: number, total: number): string => {
  const noun = total === 1 ? "project" : "projects"
  return shown === total ? `${total.toLocaleString("en")} ${noun}` : `${shown.toLocaleString("en")} of ${total.toLocaleString("en")} ${noun}`
}

export const shapeCount = (count: number | null): string =>
  count === null ? "Shapes not counted yet" : count === 1 ? "1 shape" : `${count.toLocaleString("en")} shapes`

export const ago = (at: number, now = Date.now()): string => {
  const seconds = Math.max(0, Math.round((now - at) / 1000))
  if (seconds < 60) return "just now"
  const minutes = Math.round(seconds / 60)
  if (minutes < 60) return `${minutes} min ago`
  const hours = Math.round(minutes / 60)
  if (hours < 24) return `${hours} h ago`
  return new Date(at).toLocaleDateString("en", { month: "short", day: "numeric" })
}
