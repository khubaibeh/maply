import type { EditProblem } from "../domain/path/pathEdit.ts"
import type { StorageProblem } from "../persistence/reads.ts"
import type { SaveProblem } from "../persistence/scheduler.ts"
import type { TakeoverProblem } from "../persistence/takeover.ts"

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

export const storageText: Readonly<Record<StorageProblem, string>> = {
  io: "Storage failed. Reload the page to try again.",
  busy: "Storage is busy. Reload the page to try again.",
  corrupt: "This project could not be read.",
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
