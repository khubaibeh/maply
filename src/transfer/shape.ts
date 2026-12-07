import { Data } from "effect"
import type { Element, Rect } from "../domain/model.ts"
import { normalizeAngle } from "../domain/rotation.ts"
import { contourEnds, normalizePath, type PathData, pathFault, pathFromArrays, stampPath } from "../domain/path/path.ts"
import { repairModes } from "../domain/path/pathRepair.ts"
import { historyLimits } from "../engine/history.ts"
import { cleanName, defaultName, NamePass } from "../domain/names.ts"

export type Shape = Element extends infer E ? E extends Element ? Omit<E, "id" | "orderKey"> : never : never

export const isHexColor = (value: unknown): value is string => typeof value === "string" && /^#[0-9a-f]{6}([0-9a-f]{2})?$/.test(value)

export const isPaint = (value: unknown): value is string => value === "none" || isHexColor(value)

export const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null

export const isNumber = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value)

const isSize = (value: unknown): value is number => isNumber(value) && value >= 0

const isFraction = (value: unknown): value is number => isNumber(value) && value >= 0 && value <= 1

export const isRect = (value: unknown): value is Rect =>
  isRecord(value) && isNumber(value.x) && isNumber(value.y) && isSize(value.width) && isSize(value.height)

export interface PathJson {
  readonly tags: ReadonlyArray<number>
  readonly coords: ReadonlyArray<number>
  readonly meta: ReadonlyArray<number>
}

export const pathJson = (path: PathData, closed: boolean): { readonly path: PathJson; readonly closed: boolean } => {
  const normal = normalizePath(path, closed)
  const records = normal.records()
  return {
    path: { tags: Array.from(records.tags), coords: Array.from(records.coords), meta: Array.from(records.meta) },
    closed: contourEnds(normal)
  }
}

export const turnedShape = (shape: Shape): boolean =>
  shape.type !== "circle" && shape.type !== "path" && shape.rotation !== undefined

const turnOf = (shape: Shape): Record<string, unknown> =>
  shape.type !== "circle" && shape.type !== "path" && shape.rotation !== undefined ? { rotation: shape.rotation } : {}

export const encodeShape = (shape: Shape): Record<string, unknown> => ({ ...encodeFields(shape), ...turnOf(shape) })

const encodeFields = (shape: Shape): Record<string, unknown> => {
  const base = { type: shape.type, name: shape.name, locked: shape.locked, visible: shape.visible }
  switch (shape.type) {
    case "rect":
      return {
        ...base,
        x: shape.x,
        y: shape.y,
        width: shape.width,
        height: shape.height,
        fill: shape.fill,
        stroke: shape.stroke,
        strokeWidth: shape.strokeWidth,
        bindable: shape.bindable
      }
    case "circle":
      return {
        ...base,
        cx: shape.cx,
        cy: shape.cy,
        r: shape.r,
        fill: shape.fill,
        stroke: shape.stroke,
        strokeWidth: shape.strokeWidth,
        bindable: shape.bindable
      }
    case "path":
      return {
        ...base,
        x: shape.x,
        y: shape.y,
        ...pathJson(shape.path, shape.closed),
        fill: shape.fill,
        stroke: shape.stroke,
        strokeWidth: shape.strokeWidth,
        bindable: shape.bindable
      }
    case "text":
      return {
        ...base,
        x: shape.x,
        y: shape.y,
        width: shape.width,
        height: shape.height,
        text: shape.text,
        fontSize: shape.fontSize,
        fill: shape.fill,
        bindable: false
      }
    case "image":
      return {
        ...base,
        x: shape.x,
        y: shape.y,
        width: shape.width,
        height: shape.height,
        assetId: shape.assetId,
        crop: { x: shape.crop.x, y: shape.crop.y, width: shape.crop.width, height: shape.crop.height },
        bindable: false
      }
  }
}

const isTagArray = (value: unknown): value is Array<number> =>
  Array.isArray(value) && value.every((tag) => tag === 0 || tag === 1 || tag === 2 || tag === 3 || tag === 4)

const isByteArray = (value: unknown): value is Array<number> =>
  Array.isArray(value) && value.every((byte) => Number.isInteger(byte) && byte >= 0 && byte <= 255)

const isNumberArray = (value: unknown): value is Array<number> => Array.isArray(value) && value.every(isNumber)

const parsePath = (value: unknown, meta: "meta" | "no-meta"): PathData | null => {
  if (!isRecord(value) || !isTagArray(value.tags) || !isNumberArray(value.coords)) return null
  if (value.coords.length !== value.tags.length * 6) return null
  const tags = Uint8Array.from(value.tags)
  const coords = Float64Array.from(value.coords)
  if (meta === "no-meta") return pathFromArrays(tags, coords)
  if (!isByteArray(value.meta) || value.meta.length !== value.tags.length) return null
  const path = pathFromArrays(tags, coords, Uint8Array.from(value.meta))
  return pathFault(path) === null ? path : null
}

const parseWith = (value: unknown, meta: "meta" | "no-meta"): Shape | null => {
  const shape = parseFields(value, meta)
  if (shape === null || !isRecord(value) || value.rotation === undefined) return shape
  if (shape.type === "circle" || shape.type === "path" || !isNumber(value.rotation)) return null
  const rotation = normalizeAngle(value.rotation)
  return rotation === 0 ? shape : { ...shape, rotation }
}

export const nameless = "\u0000"

export const loadName = (name: string, type: Shape["type"]): string => name === nameless ? defaultName(type) : cleanName(name)

export const nameMissing = <S extends Shape>(shapes: ReadonlyArray<S>): { readonly shapes: ReadonlyArray<S>; readonly named: number } => {
  let missing = 0
  for (const shape of shapes) if (shape.name === nameless) missing++
  if (missing === 0) return { shapes, named: 0 }
  const taken = new Set<string>()
  for (const shape of shapes) if (shape.name !== nameless) taken.add(shape.name)
  const pass = new NamePass(taken)
  return { shapes: shapes.map((shape) => shape.name === nameless ? { ...shape, name: pass.take(defaultName(shape.type)) } : shape), named: missing }
}

const parseFields = (value: unknown, meta: "meta" | "no-meta"): Shape | null => {
  if (!isRecord(value) || typeof value.locked !== "boolean" || typeof value.visible !== "boolean") return null
  const base = { name: typeof value.name === "string" ? cleanName(value.name) : nameless, locked: value.locked, visible: value.visible }
  const { x, y, width, height, fill, stroke, strokeWidth, bindable } = value
  const paint = isPaint(fill) && isPaint(stroke) && isSize(strokeWidth) && typeof bindable === "boolean"
  const box = isNumber(x) && isNumber(y) && isSize(width) && isSize(height)
  switch (value.type) {
    case "rect":
      return paint && box ? { ...base, type: "rect", x, y, width, height, fill, stroke, strokeWidth, bindable } : null
    case "circle": {
      const { cx, cy, r } = value
      return paint && isNumber(cx) && isNumber(cy) && isSize(r) ? { ...base, type: "circle", cx, cy, r, fill, stroke, strokeWidth, bindable } : null
    }
    case "text": {
      const { text, fontSize } = value
      if (!box || typeof text !== "string" || !isNumber(fontSize) || fontSize <= 0 || !isPaint(fill)) return null
      return { ...base, type: "text", x, y, width, height, text, fontSize, fill, bindable: false }
    }
    case "image": {
      const { assetId, crop } = value
      if (!box || (assetId !== null && typeof assetId !== "string") || !isRecord(crop)) return null
      if (!isFraction(crop.x) || !isFraction(crop.y) || !isFraction(crop.width) || !isFraction(crop.height)) return null
      return { ...base, type: "image", x, y, width, height, assetId, crop: { x: crop.x, y: crop.y, width: crop.width, height: crop.height }, bindable: false }
    }
    case "path": {
      if (!paint || !isNumber(x) || !isNumber(y) || typeof value.closed !== "boolean") return null
      const path = parsePath(value.path, meta)
      if (path === null) return null
      const normal = normalizePath(path, value.closed)
      return { ...base, type: "path", x, y, path: normal, closed: contourEnds(normal), fill, stroke, strokeWidth, bindable }
    }
    default:
      return null
  }
}

export const parseShape = (value: unknown): Shape | null => parseWith(value, "meta")

export const parseLegacyShape = (value: unknown): Shape | null => parseWith(value, "no-meta")

export const repairShape = <S extends Shape>(shape: S): { readonly shape: S; readonly repaired: number } => {
  if (shape.type !== "path") return { shape, repaired: 0 }
  const fixed = repairModes(shape.path)
  return fixed.repaired === 0 ? { shape, repaired: 0 } : { shape: { ...shape, path: stampPath(fixed.path) }, repaired: fixed.repaired }
}

export const payloadSize = (shape: Shape): number =>
  shape.type === "path" ? shape.path.byteLength : shape.type === "text" ? shape.text.length * 2 : 0

export class ShapeTooBig extends Data.TaggedError("ShapeTooBig")<{
  readonly name: string
  readonly bytes: number
  readonly limit: number
}> {}

export const oversized = (shape: Shape): ShapeTooBig | null => {
  const bytes = payloadSize(shape)
  return bytes > historyLimits.payload ? new ShapeTooBig({ name: shape.name, bytes, limit: historyLimits.payload }) : null
}
