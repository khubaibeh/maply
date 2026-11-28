import { shapeRect, translateElement } from "../domain/geometry.ts"
import type { Element, Rect } from "../domain/model.ts"
import { keysBetween } from "../domain/order.ts"
import { type Command, planned, UNCHANGED } from "../engine/commands.ts"
import type { EngineCore } from "../engine/engine.ts"
import { freshName, newId, topKey } from "../engine/steps.ts"

interface Clip {
  readonly token: string
  readonly elements: ReadonlyArray<Element>
  readonly box: Rect
}

let clip: Clip | null = null
let viewport = { width: 1, height: 1 }

export const clipToken = (token: string): string => `mappd-clip:${token}`

export const setViewport = (width: number, height: number): void => {
  viewport = { width, height }
}

export const hasClip = (): boolean => clip !== null

export const clipText = (): string | null => clip === null ? null : clipToken(clip.token)

const boxOf = (elements: ReadonlyArray<Element>): Rect => {
  let x0 = Infinity
  let y0 = Infinity
  let x1 = -Infinity
  let y1 = -Infinity
  for (const element of elements) {
    const rect = shapeRect(element)
    x0 = Math.min(x0, rect.x)
    y0 = Math.min(y0, rect.y)
    x1 = Math.max(x1, rect.x + rect.width)
    y1 = Math.max(y1, rect.y + rect.height)
  }
  return { x: x0, y: y0, width: x1 - x0, height: y1 - y0 }
}

export const copySelection = (core: EngineCore): string | null => {
  const selection = core.session.selection
  if (selection.size === 0) return null
  const rank = core.document.rank
  const ids = selection.ids.slice().sort((a, b) => rank.get(a)! - rank.get(b)!)
  const elements: Array<Element> = []
  for (const id of ids) {
    const element = core.document.byId.get(id)
    if (element !== undefined) elements.push(element)
  }
  if (elements.length === 0) return null
  clip = { token: Math.random().toString(36).slice(2), elements, box: boxOf(elements) }
  return clipToken(clip.token)
}

export const pasteOffset = (box: Rect, view: { x: number; y: number; zoom: number }, width: number, height: number): { dx: number; dy: number } => {
  const vx0 = view.x
  const vy0 = view.y
  const vx1 = view.x + width / view.zoom
  const vy1 = view.y + height / view.zoom
  const visible = box.x < vx1 && box.x + box.width > vx0 && box.y < vy1 && box.y + box.height > vy0
  if (visible) return { dx: 0, dy: 0 }
  return {
    dx: Math.round((vx0 + vx1) / 2 - (box.x + box.width / 2)),
    dy: Math.round((vy0 + vy1) / 2 - (box.y + box.height / 2))
  }
}

const pasteCommand = (elements: ReadonlyArray<Element>, dx: number, dy: number): Command => (context) => {
  if (elements.length === 0) return UNCHANGED
  const keys = keysBetween(topKey(context), null, elements.length)
  const counters = new Map<string, number>()
  const added = elements.map((element, i) => ({
    ...translateElement(element, dx, dy),
    name: freshName(context.indexes.names, counters, element.name),
    id: newId(),
    orderKey: keys[i]!,
    locked: false
  }) as Element)
  return planned({
    changeSet: { label: "Paste", elements: added.map((after) => ({ kind: "add", after })) },
    selectionAfter: { kind: "set", ids: added.map((element) => element.id) }
  })
}

export const pasteClip = (core: EngineCore, at: { readonly x: number; readonly y: number } | null = null): boolean => {
  if (clip === null || core.access.mode !== "ready") return false
  const view = core.camera
  const offset = at === null
    ? pasteOffset(clip.box, view, viewport.width, viewport.height)
    : { dx: Math.round(view.x + at.x / view.zoom - clip.box.x), dy: Math.round(view.y + at.y / view.zoom - clip.box.y) }
  core.run(pasteCommand(clip.elements, offset.dx, offset.dy))
  return true
}

export const cutSelection = (core: EngineCore): string | null => {
  if (core.access.mode !== "ready") return null
  const text = copySelection(core)
  if (text === null) return null
  const ids = core.session.selection.ids
  core.run((context) =>
    planned({
      changeSet: {
        label: "Cut",
        elements: ids.flatMap((id) => {
          const before = context.document.byId.get(id)
          return before === undefined ? [] : [{ kind: "remove" as const, before }]
        })
      },
      selectionAfter: { kind: "none" }
    })
  )
  return text
}
