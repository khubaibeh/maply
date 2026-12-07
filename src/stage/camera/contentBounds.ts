import { isTranslation, placeElement, shapeRect } from "../../domain/geometry.ts"
import { changeAfter, changeBefore, changeId, type Element, type Rect, type SlotMove } from "../../domain/model.ts"
import type { DocumentRead } from "../../engine/document.ts"
import type { SceneChange } from "../../engine/publisher.ts"

interface Edges {
  x0: number
  y0: number
  x1: number
  y1: number
}

const edgesOf = (element: Element | null | undefined): Edges | null => {
  if (element === null || element === undefined || !element.visible) return null
  const rect = shapeRect(element)
  return { x0: rect.x, y0: rect.y, x1: rect.x + rect.width, y1: rect.y + rect.height }
}

const grow = (edges: Edges | null, by: Edges): Edges => {
  if (edges === null) return { ...by }
  if (by.x0 < edges.x0) edges.x0 = by.x0
  if (by.y0 < edges.y0) edges.y0 = by.y0
  if (by.x1 > edges.x1) edges.x1 = by.x1
  if (by.y1 > edges.y1) edges.y1 = by.y1
  return edges
}

const leavesEdge = (edges: Edges, before: Edges, after: Edges | null): boolean =>
  (before.x0 <= edges.x0 && (after === null || after.x0 > before.x0)) ||
  (before.y0 <= edges.y0 && (after === null || after.y0 > before.y0)) ||
  (before.x1 >= edges.x1 && (after === null || after.x1 < before.x1)) ||
  (before.y1 >= edges.y1 && (after === null || after.y1 < before.y1))

export class ContentBounds {
  private generation = -1
  private revision = -1
  private edges: Edges | null = null
  private shown: Rect | null = null
  private readonly at = new Float64Array(2)

  rect(document: DocumentRead): Rect | null {
    if (this.generation !== document.generation || this.revision !== document.revision) this.scan(document)
    const edges = this.edges
    if (edges === null) return null
    this.shown ??= { x: edges.x0, y: edges.y0, width: edges.x1 - edges.x0, height: edges.y1 - edges.y0 }
    return this.shown
  }

  apply(change: SceneChange, document: DocumentRead): void {
    if (change.kind === "load" || this.generation !== document.generation || this.revision + 1 !== document.revision) {
      this.generation = -1
      return
    }
    const changeSet = change.kind === "commit" ? change.commit.changeSet : change.changeSet
    const forward = change.kind === "remote" || change.commit.direction === "forward"
    const moves = changeSet.moves ?? []
    this.revision = document.revision
    if (
      moves.length > 1 ||
      (moves.length === 1 && (changeSet.elements.length > 0 || (changeSet.transform !== undefined && !isTranslation(changeSet.transform.matrix))))
    ) {
      this.generation = -1
      return
    }
    for (const item of changeSet.elements) {
      const before = edgesOf(forward ? changeBefore(item) : changeAfter(item))
      if (!this.place(before, edgesOf(document.byId.get(changeId(item))))) return
    }
    for (const move of moves) {
      if (!this.shift(move, forward ? 1 : -1, document)) return
    }
  }

  private place(before: Edges | null, after: Edges | null): boolean {
    if (before !== null && this.edges !== null && leavesEdge(this.edges, before, after)) {
      this.generation = -1
      return false
    }
    if (after !== null) {
      this.edges = grow(this.edges, after)
      this.shown = null
    }
    return true
  }

  private shift(move: SlotMove, sign: number, document: DocumentRead): boolean {
    let group: Edges | null = null
    for (const id of move.ids) {
      const element = document.placed(id, this.at, 0)
      const edges = edgesOf(element === undefined ? null : placeElement(element, this.at[0]!, this.at[1]!))
      if (edges !== null) group = grow(group, edges)
    }
    const edges = this.edges
    if (group === null || edges === null) return this.place(null, group)
    const dx = move.dx * sign
    const dy = move.dy * sign
    const slack = 1e-9 * (1 + Math.abs(edges.x0) + Math.abs(edges.y0) + Math.abs(edges.x1) + Math.abs(edges.y1) + Math.abs(dx) + Math.abs(dy))
    if (
      (dx > 0 && group.x0 - dx <= edges.x0 + slack) || (dy > 0 && group.y0 - dy <= edges.y0 + slack) ||
      (dx < 0 && group.x1 - dx >= edges.x1 - slack) || (dy < 0 && group.y1 - dy >= edges.y1 - slack)
    ) {
      this.generation = -1
      return false
    }
    return this.place(null, group)
  }

  private scan(document: DocumentRead): void {
    let edges: Edges | null = null
    for (const element of document.byId.values()) {
      const each = edgesOf(element)
      if (each !== null) edges = grow(edges, each)
    }
    this.edges = edges
    this.shown = null
    this.generation = document.generation
    this.revision = document.revision
  }
}
