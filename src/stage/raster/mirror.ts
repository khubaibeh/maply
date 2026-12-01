import { invert, translation } from "../../domain/geometry.ts"
import { type Affine, changeAfter, changeBefore, changeId, type ChangeSet, type Element, type Id } from "../../domain/model.ts"
import type { DocumentRead } from "../../engine/document.ts"
import type { SceneChange } from "../../engine/publisher.ts"
import { type PlainElement, toPlain } from "./draw.ts"
import type { ToWorker } from "./protocol.ts"

const putChunk = 2000
const idChunk = 20_000

interface Work {
  readonly kind: "reset" | "change"
  readonly target: number
  readonly elements: ReadonlyArray<Element> | null
  readonly changeSet: ChangeSet | null
  readonly forward: boolean
  at: number
  started: boolean
  unit: number
}

interface MoveUnit {
  readonly ids: ReadonlyArray<Id>
  readonly matrix: Affine
}

const unitsOf = (changeSet: ChangeSet, forward: boolean): ReadonlyArray<MoveUnit> => {
  const moves = changeSet.moves!
  const transform = changeSet.transform
  if (transform?.certified === true && moves.length > 0) {
    return [{ ids: moves[0]!.ids, matrix: forward ? transform.matrix : invert(transform.matrix) }]
  }
  const units = moves.map((move) => ({ ids: move.ids, matrix: translation(forward ? move.dx : -move.dx, forward ? move.dy : -move.dy) }))
  return forward ? units : units.reverse()
}


export class Mirror {
  generation = 0
  revision = 0
  private readonly queue: Array<SceneChange> = []
  private work: Work | null = null
  private readonly document: () => DocumentRead
  private readonly now: () => number

  constructor(document: () => DocumentRead, now: () => number) {
    this.document = document
    this.now = now
  }

  get idle(): boolean {
    return this.work === null && this.queue.length === 0
  }

  get pending(): number {
    return this.queue.length + (this.work === null ? 0 : 1)
  }

  enqueue(change: SceneChange): void {
    this.queue.push(change)
  }

  snapshot(): void {
    const document = this.document()
    this.queue.length = 0
    this.generation = document.generation
    this.work = {
      kind: "reset",
      target: document.revision,
      elements: Array.from(document.byId.values()),
      changeSet: null,
      forward: true,
      at: 0,
      started: false,
      unit: 0
    }
  }

  encode(budgetMs: number, send: (message: ToWorker) => void): boolean {
    const start = this.now()
    let sent = false
    while (this.now() - start < budgetMs) {
      if (this.work === null) {
        const change = this.queue.shift()
        if (change === undefined) break
        if (change.kind === "load" || this.generation !== this.document().generation) {
          this.snapshot()
          continue
        }
        const changeSet = change.kind === "commit" ? change.commit.changeSet : change.changeSet
        const target = change.kind === "commit" ? change.commit.revision : change.revision
        const forward = change.kind === "remote" || change.commit.direction === "forward"
        this.work = { kind: "change", target, elements: null, changeSet, forward, at: 0, started: false, unit: 0 }
      }
      this.step(this.work, send)
      sent = true
    }
    return sent
  }

  private step(work: Work, send: (message: ToWorker) => void): void {
    if (work.kind === "reset") {
      if (!work.started) {
        send({ kind: "reset", generation: this.generation, revision: 0 })
        work.started = true
      }
      const elements = work.elements!
      const end = Math.min(elements.length, work.at + putChunk)
      const put: Array<PlainElement> = []
      for (let i = work.at; i < end; i++) put.push(toPlain(elements[i]!))
      work.at = end
      const final = end >= elements.length
      send({
        kind: "apply",
        generation: this.generation,
        base: this.revision,
        target: work.target,
        put,
        removed: [],
        transform: null,
        final
      })
      if (final) this.finish(work)
      return
    }
    const changeSet = work.changeSet!
    if (changeSet.moves !== undefined) {
      this.stepMoves(work, changeSet, send)
      return
    }
    const changes = changeSet.elements
    const transform = changeSet.transform
    if (transform?.certified === true) {
      const matrix = work.forward ? transform.matrix : invert(transform.matrix)
      const end = Math.min(changes.length, work.at + idChunk)
      const ids: Array<Id> = []
      for (let i = work.at; i < end; i++) ids.push(changeId(changes[i]!))
      work.at = end
      const final = end >= changes.length
      send({
        kind: "apply",
        generation: this.generation,
        base: this.revision,
        target: work.target,
        put: [],
        removed: [],
        transform: { ids, matrix },
        final
      })
      if (final) this.finish(work)
      return
    }
    const end = Math.min(changes.length, work.at + putChunk)
    const put: Array<PlainElement> = []
    const removed: Array<Id> = []
    for (let i = work.at; i < end; i++) {
      const change = changes[i]!
      const next = work.forward ? changeAfter(change) : changeBefore(change)
      if (next === null) removed.push(changeId(change))
      else put.push(toPlain(next))
    }
    work.at = end
    const final = end >= changes.length
    send({
      kind: "apply",
      generation: this.generation,
      base: this.revision,
      target: work.target,
      put,
      removed,
      transform: null,
      final
    })
    if (final) this.finish(work)
  }

  private stepMoves(work: Work, changeSet: ChangeSet, send: (message: ToWorker) => void): void {
    const units = unitsOf(changeSet, work.forward)
    const unit = units[work.unit]
    if (unit === undefined) {
      send({
        kind: "apply",
        generation: this.generation,
        base: this.revision,
        target: work.target,
        put: [],
        removed: [],
        transform: null,
        final: true
      })
      this.finish(work)
      return
    }
    const end = Math.min(unit.ids.length, work.at + idChunk)
    const ids = unit.ids.slice(work.at, end)
    work.at = end
    const last = end >= unit.ids.length
    if (last) {
      work.unit++
      work.at = 0
    }
    const final = last && work.unit >= units.length
    send({
      kind: "apply",
      generation: this.generation,
      base: this.revision,
      target: work.target,
      put: [],
      removed: [],
      transform: { ids, matrix: unit.matrix },
      final
    })
    if (final) this.finish(work)
  }

  private finish(work: Work): void {
    this.revision = work.target
    this.work = null
  }
}
