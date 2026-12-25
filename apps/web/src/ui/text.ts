import type { GridNotice } from "../domain/grid.ts"
import type { EditProblem } from "../domain/path/pathEdit.ts"
import type { StorageProblem } from "../persistence/reads.ts"
import type { SaveProblem } from "../persistence/scheduler.ts"
import type { TakeoverProblem } from "../persistence/takeover.ts"
import type { StorageError } from "../persistence/reads.ts"
import type { ProjectFileError } from "../transfer/projectFile.ts"
import type { ShapeTooBig } from "../transfer/shape.ts"
import type { SvgImportError } from "../transfer/svgImport.ts"
import type { ZipError } from "../transfer/zip.ts"

export const editProblemText: Readonly<Record<EditProblem, string>> = {
  "point-gone": "That point is gone",
  "no-handle": "That side has no handle",
  "no-segment": "That side has no segment",
  "no-direction": "No usable direction here",
  "segment-gone": "That segment is gone",
  "near-end": "Too close to an end to bend",
  "outside-segment": "Pick a spot inside the segment",
  "needs-two-sides": "This point needs a segment on each side",
  "two-ends": "Select exactly two open ends",
  "contour-closed": "This contour is closed",
  "contour-empty": "This contour has no segment",
  "point-no-segment": "That point has no segment",
  "not-editing": "Not editing points",
  "select-two-points": "Select 2 or more points",
  locked: "Unlock the path to edit points",
  hidden: "Show the path to edit points",
  "select-point": "Select a point first",
  "select-one-point": "Select one point first",
  "select-one-segment": "Select one segment first",
  "select-segment": "Select a segment first",
  "already-curve": "Already a curve. Drag it to bend.",
  "already-curves": "Already curves. Drag one to bend it.",
  "already-straight": "These segments are straight",
  "select-point-or-segment": "Select a point or segment first",
  "one-open-contour": "Select points on one open contour",
  "one-open-end": "Select one open end",
  "not-a-number": "Enter a number",
  "select-handle": "Select a handle first",
  "no-incoming": "This point has no incoming segment",
  "no-outgoing": "This point has no outgoing segment",
  "not-path": "Only paths have points"
}

export const repairNotice = (count: number): string =>
  count === 1
    ? "Fixed 1 point type that did not match its handles"
    : `Fixed ${count.toLocaleString("en")} point types that did not match their handles`

export const shortCount = (count: number): string =>
  count < 1000 ? String(count) : count < 10_000 ? `${(Math.floor(count / 100) / 10).toFixed(1)}k` : `${Math.floor(count / 1000)}k`

const many = (count: number, one: string, more: string): string =>
  count === 1 ? `1 ${one}` : `${count.toLocaleString("en")} ${more}`

export const gridNoticeText = (notice: GridNotice): string => {
  switch (notice.kind) {
    case "unreadable":
      return "The name grid could not be read, so it was reset."
    case "rows-cut":
      return `Cut ${many(notice.count, "row", "rows")} past the grid limit.`
    case "columns-cut":
      return `Cut ${many(notice.count, "column", "columns")} past the grid limit.`
    case "cells-cut":
      return `Dropped ${many(notice.count, "cell", "cells")} outside the grid columns.`
    case "keys-cleaned":
      return `Trimmed ${many(notice.count, "key", "keys")} in the name grid.`
  }
}

export const namedNotice = (count: number): string => `Named ${many(count, "shape that had no name", "shapes that had no name")}.`

export const loadNotes = (named: number, notices: ReadonlyArray<GridNotice>): Array<string> =>
  [...(named > 0 ? [namedNotice(named)] : []), ...notices.map(gridNoticeText)]

export const demoNotice = "Could not load the Starry Night demo."

export const loadNotice = (repaired: number, notes: ReadonlyArray<string>): string | null => {
  const all = [...(repaired > 0 ? [repairNotice(repaired)] : []), ...notes]
  return all.length === 0 ? null : all.join(" ")
}

export const storageText: Readonly<Record<StorageProblem, string>> = {
  io: "Storage failed. Reload the page to try again.",
  busy: "Storage is busy. Reload the page to try again.",
  corrupt: "The saved data could not be read. Your other projects are safe.",
  "install-rejected": "This project could not be loaded.",
  "not-owner": "Another tab is editing this project.",
  fenced: "Another tab took over this project.",
  unsaved: "Could not save this project. It stays open.",
  "not-created": "Could not save the new project. The last one stays open."
}

export const saveText = (problem: SaveProblem | null): string =>
  problem === null
    ? "Saved."
    : problem === "not-owner"
    ? "This tab cannot save. Take over first."
    : "Save failed. Your work is still here."

export const takeoverText = (
  kind: "granted" | "cancelled" | "failed" | "declined",
  problem: TakeoverProblem | null
): string | null => {
  if (kind === "granted") return "You can edit here now."
  if (kind !== "failed" || problem === "removed") return null
  if (problem === "handoff-failed") return "The other tab could not save, so it kept editing."
  return "Take over did not finish. Try again."
}

export const setupText = {
  storage: "Storage is not available in this browser.",
  locks: "This page needs a secure (https) connection to save."
} as const

const projectFileText: Readonly<Record<ProjectFileError["reason"], string>> = {
  "not-project": "This file is not a mappd project.",
  newer: "This file comes from a newer version of mappd. Update mappd to open it.",
  broken: "This file is damaged, so mappd can't open it.",
  "too-big": "This file is too big to open."
}

const svgImportText: Readonly<Record<SvgImportError["reason"], string>> = {
  foreign: "This SVG was not exported from mappd.",
  changed: "This SVG changed after export, so mappd can't read it.",
  newer: "This SVG comes from a newer version of mappd. Update mappd to open it.",
  "too-big": "This SVG is too big to open."
}

const megabytes = (bytes: number): string => (bytes / 1_048_576).toLocaleString("en", { maximumFractionDigits: 1 })

export type TransferError = ProjectFileError | SvgImportError | ShapeTooBig | StorageError | ZipError

export const transferText = (error: TransferError): string => {
  switch (error._tag) {
    case "ProjectFileError":
      return projectFileText[error.reason]
    case "SvgImportError":
      return svgImportText[error.reason]
    case "ShapeTooBig":
      return `“${error.name}” holds ${megabytes(error.bytes)} MB. The limit for one shape is ${megabytes(error.limit)} MB.`
    case "StorageError":
      return storageText[error.reason]
    case "ZipError":
      return "Export failed. The project is too big for one file."
  }
}

export const missingImagesText = (names: ReadonlyArray<string>): string | null => {
  if (names.length === 0) return null
  const shown = names.slice(0, 3).map((name) => `“${name}”`).join(", ")
  const more = names.length > 3 ? ` and ${(names.length - 3).toLocaleString("en")} more` : ""
  return `No image data for ${shown}${more}. They show as grey boxes.`
}

export const savedText = (target: "picker" | "download", name: string): string =>
  target === "download" ? "Download started." : `Saved “${name}”.`
