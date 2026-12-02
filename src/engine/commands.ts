import type { ScaleProblem } from "../domain/geometry.ts"
import type { ChangeSet, Id } from "../domain/model.ts"
import type { EditProblem } from "../domain/path/pathEdit.ts"
import type { DocumentRead } from "./document.ts"
import type { IndexRead } from "./indexes/indexes.ts"
import type { Commit } from "./publisher.ts"
import type { PointMarks, PointSelect } from "./points.ts"
import type { GestureId, SelectIntent, SelectionRef } from "./session.ts"

export type EditError =
  | { readonly kind: "locked"; readonly ids: ReadonlyArray<Id> }
  | { readonly kind: "read-only" }
  | { readonly kind: "loading" }
  | { readonly kind: "closed" }
  | { readonly kind: "busy" }
  | { readonly kind: "stale" }
  | { readonly kind: "invalid"; readonly reason: InvalidReason }

export type InvalidReason =
  | { readonly kind: "missing"; readonly id: Id }
  | { readonly kind: "duplicate"; readonly id: Id }
  | { readonly kind: "members" }
  | { readonly kind: "empty-selection" }
  | { readonly kind: "foreign-prepare" }
  | { readonly kind: "order-collision" }
  | { readonly kind: "zero-size" }
  | { readonly kind: "no-room" }
  | { readonly kind: "no-turn" }
  | { readonly kind: "grid-range" }
  | { readonly kind: "grid-limit"; readonly limit: "rows" | "columns" | "cells" }
  | { readonly kind: "key-column" }
  | { readonly kind: "scale"; readonly problem: ScaleProblem }
  | { readonly kind: "payload"; readonly bytes: number }
  | { readonly kind: "defect" }
  | { readonly kind: "edit"; readonly problem: EditProblem }

export interface CommandContext {
  readonly document: DocumentRead
  readonly indexes: IndexRead
  readonly selection: SelectionRef
  readonly newId: () => Id
}

export interface PointsPlan {
  readonly marks?: PointMarks
  readonly select?: PointSelect
  readonly topology?: boolean
  readonly exit?: boolean
}

export interface EditPlan {
  readonly changeSet: ChangeSet
  readonly selectionAfter?: SelectIntent
  readonly coalesce?: string
  readonly points?: PointsPlan
}

export interface Unchanged {
  readonly kind: "unchanged"
}

export interface Rejected {
  readonly kind: "rejected"
  readonly error: EditError
}

export interface Applied {
  readonly kind: "applied"
  readonly commit: Commit
}

export interface Started {
  readonly kind: "started"
  readonly id: GestureId
}

export interface Moved {
  readonly kind: "moved"
}

export interface Cancelled {
  readonly kind: "cancelled"
}

export interface Installed {
  readonly kind: "installed"
}

export interface Selected {
  readonly kind: "selected"
}

export interface Planned {
  readonly kind: "planned"
  readonly plan: EditPlan
}

export type PlanOutcome = Planned | Unchanged | Rejected

export type Outcome = Applied | Unchanged | Rejected

export type Command = (context: CommandContext) => PlanOutcome

export const UNCHANGED: Unchanged = { kind: "unchanged" }
export const MOVED: Moved = { kind: "moved" }
export const CANCELLED: Cancelled = { kind: "cancelled" }
export const SELECTED: Selected = { kind: "selected" }
export const INSTALLED: Installed = { kind: "installed" }

const rejections = new Map<EditError, Rejected>()

export const reject = (error: EditError): Rejected => {
  let hit = rejections.get(error)
  if (hit === undefined) {
    hit = { kind: "rejected", error }
    if (error.kind !== "locked" && error.kind !== "invalid") rejections.set(error, hit)
  }
  return hit
}

export const invalid = (reason: InvalidReason): Rejected => reject({ kind: "invalid", reason })

export const planned = (plan: EditPlan): Planned => ({ kind: "planned", plan })

export const isEmpty = (changeSet: ChangeSet): boolean =>
  changeSet.elements.length === 0 && changeSet.moves === undefined && changeSet.canvas === undefined && changeSet.name === undefined &&
  changeSet.grid === undefined
