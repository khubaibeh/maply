import { Context, Effect, Layer, Option, Random, Result } from "effect"
import { fitGroup } from "../../domain/bounds.ts"
import { shapeRect, translateElement } from "../../domain/geometry.ts"
import type { Element, Rect } from "../../domain/model.ts"
import { keysBetween } from "../../domain/order.ts"
import { type Command, planned, UNCHANGED } from "../../engine/commands.ts"
import type { ClipPort } from "../../engine/actions.ts"
import type { EngineCore } from "../../engine/engine.ts"
import { topKey } from "../../engine/steps.ts"
import { NamePass } from "../../domain/names.ts"
import { encodeShape, isRecord, isRect, loadName, parseLegacyShape, parseShape, repairShape, turnedShape } from "../../transfer/shape.ts"

export const clipType = "application/x-mappd+json"

export const assetLimits = {
  cacheBytes: 48 * 1024 * 1024,
  clipBytes: 12 * 1024 * 1024
} as const

interface ClipAsset {
  readonly type: string
  readonly data: string
}

export interface ClipPayload {
  readonly kind: "mappd-clip"
  readonly version: 2 | 3
  readonly token: string
  readonly box: Rect
  readonly elements: ReadonlyArray<Element>
  readonly assets: Readonly<Record<string, ClipAsset>>
  readonly repaired: number
}

export interface ClipOut {
  readonly json: string
  readonly html: string
  readonly text: string
}

interface Clip {
  readonly token: string
  readonly elements: ReadonlyArray<Element>
  readonly box: Rect
  readonly text: string
}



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

export const plainText = (elements: ReadonlyArray<Element>): string => {
  const texts = elements.flatMap((element) => element.type === "text" && element.text !== "" ? [element.text] : [])
  return texts.length > 0 ? texts.join("\n\n") : elements.map((element) => element.name).join("\n")
}

const toBase64 = (bytes: ArrayBuffer): string => {
  const view = new Uint8Array(bytes)
  let out = ""
  for (let i = 0; i < view.length; i += 0x8000) out += String.fromCharCode(...view.subarray(i, i + 0x8000))
  return btoa(out)
}

const fromBase64 = (data: string): ArrayBuffer => {
  const raw = atob(data)
  const view = new Uint8Array(raw.length)
  for (let i = 0; i < raw.length; i++) view[i] = raw.charCodeAt(i)
  return view.buffer
}

export const clipVersion = 3

export const plainClipVersion = 2

const escapeHtml = (text: string): string =>
  text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;")

const unescapeHtml = (text: string): string =>
  text.replace(/&quot;/g, "\"").replace(/&gt;/g, ">").replace(/&lt;/g, "<").replace(/&amp;/g, "&")

export interface CachedAsset {
  readonly bytes: ArrayBuffer
  readonly type: string
}

export const encodeClip = (
  token: string,
  elements: ReadonlyArray<Element>,
  box: Rect,
  text: string,
  assets: ReadonlyMap<string, CachedAsset>
): ClipOut => {
  const carried: Record<string, ClipAsset> = {}
  let budget: number = assetLimits.clipBytes
  for (const element of elements) {
    if (element.type !== "image" || element.assetId === null || carried[element.assetId] !== undefined) continue
    const asset = assets.get(element.assetId)
    if (asset === undefined || asset.bytes.byteLength > budget) continue
    budget -= asset.bytes.byteLength
    carried[element.assetId] = { type: asset.type, data: toBase64(asset.bytes) }
  }
  const json = JSON.stringify({ kind: "mappd-clip", version: elements.some(turnedShape) ? clipVersion : plainClipVersion, token, box, elements: elements.map((element) => ({ id: element.id, orderKey: element.orderKey, ...encodeShape(element) })), assets: carried })
  const html = `<pre data-mappd-clip="${escapeHtml(json)}">${escapeHtml(text)}</pre>`
  return { json, html, text }
}

const decodeElement = (value: unknown, version: number, index: number): Element | null => {
  const shape = version === 1 ? parseLegacyShape(value) : parseShape(value)
  return shape === null ? null : { ...shape, id: `clip_${index}`, orderKey: "" }
}

const parseJson = (json: string): Result.Result<unknown, unknown> => Result.try(() => JSON.parse(json) as unknown)

export const decodeClip = (json: string): ClipPayload | null => {
  const parsed = parseJson(json)
  if (Result.isFailure(parsed)) return null
  const value = parsed.success
  if (!isRecord(value) || value.kind !== "mappd-clip" || (value.version !== 1 && value.version !== plainClipVersion && value.version !== clipVersion) || typeof value.token !== "string") return null
  if (!isRect(value.box)) return null
  if (!Array.isArray(value.elements) || value.elements.length === 0) return null
  const elements: Array<Element> = []
  let repaired = 0
  for (const item of value.elements) {
    const element = decodeElement(item, value.version, elements.length)
    if (element === null) return null
    const fixed = repairShape(element)
    repaired += fixed.repaired
    elements.push(fixed.shape)
  }
  const carried: Record<string, ClipAsset> = {}
  if (isRecord(value.assets)) {
    for (const [id, asset] of Object.entries(value.assets)) {
      if (isRecord(asset) && typeof asset.type === "string" && typeof asset.data === "string") {
        carried[id] = { type: asset.type, data: asset.data }
      }
    }
  }
  return {
    kind: "mappd-clip",
    version: clipVersion,
    token: value.token,
    box: value.box,
    elements,
    assets: carried,
    repaired
  }
}

export const clipUnreadable = "This clip could not be read."
export const clipNewer = "This clip comes from a newer version of mappd. Reload to paste it."

export type ClipRead =
  | { readonly kind: "none" }
  | { readonly kind: "clip"; readonly payload: ClipPayload }
  | { readonly kind: "bad"; readonly notice: string }

const noClip: ClipRead = { kind: "none" }

const newerClip = (json: string): boolean => {
  const parsed = parseJson(json)
  if (Result.isFailure(parsed)) return false
  const value = parsed.success
  return isRecord(value) && value.kind === "mappd-clip" && typeof value.version === "number" && value.version > clipVersion
}

export const readClipJson = (json: string): ClipRead => {
  const payload = decodeClip(json)
  if (payload !== null) return { kind: "clip", payload }
  return { kind: "bad", notice: newerClip(json) ? clipNewer : clipUnreadable }
}

export const readClipHtml = (html: string): ClipRead => {
  const match = /data-mappd-clip="([^"]*)"/.exec(html)
  return match === null ? noClip : readClipJson(unescapeHtml(match[1]!))
}

export const readClipData = (data: { getData(type: string): string }): ClipRead => {
  const json = data.getData(clipType)
  if (json !== "") return readClipJson(json)
  const html = data.getData("text/html")
  return html === "" ? noClip : readClipHtml(html)
}

export type PutAsset<E> = (bytes: ArrayBuffer, type: string) => Effect.Effect<string, E>



export const writeClipData = (data: DataTransfer, out: ClipOut): void => {
  data.setData("text/plain", out.text)
  data.setData("text/html", out.html)
  data.setData(clipType, out.json)
}

export const sendToSystem = (out: ClipOut): void => {
  if (typeof document === "undefined") return
  let sent = false
  const write = (event: ClipboardEvent) => {
    if (event.clipboardData === null) return
    event.preventDefault()
    event.stopImmediatePropagation()
    writeClipData(event.clipboardData, out)
    sent = true
  }
  document.addEventListener("copy", write, { capture: true })
  try {
    document.execCommand("copy")
  } catch {
    sent = false
  }
  document.removeEventListener("copy", write, { capture: true })
  if (sent || typeof navigator === "undefined" || navigator.clipboard === undefined) return
  navigator.clipboard.writeText(out.text).catch(() => undefined)
}

export const textPasteLimit = 50_000

export const textCutNotice = "Pasted the first 50,000 characters."

export const capPastedText = (text: string): { readonly text: string; readonly cut: boolean } => {
  const clean = text.replace(/\r\n?/g, "\n")
  return clean.length > textPasteLimit ? { text: clean.slice(0, textPasteLimit), cut: true } : { text: clean, cut: false }
}

const textTopGap = 24

export const textSpot = (
  size: { readonly width: number; readonly height: number },
  at: { readonly x: number; readonly y: number } | null,
  view: { readonly x: number; readonly y: number; readonly zoom: number },
  width: number,
  height: number
): { x: number; y: number } => {
  const tall = size.height * view.zoom > height
  if (at !== null) return tall ? { x: Math.round(at.x), y: Math.round(at.y) } : { x: Math.round(at.x - size.width / 2), y: Math.round(at.y - size.height / 2) }
  const cx = view.x + width / 2 / view.zoom
  const cy = view.y + height / 2 / view.zoom
  return { x: Math.round(cx - size.width / 2), y: Math.round(tall ? view.y + textTopGap / view.zoom : cy - size.height / 2) }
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

const pasteCommand = (elements: ReadonlyArray<Element>, dx: number, dy: number, label: string): Command => (context) => {
  if (elements.length === 0) return UNCHANGED
  const keys = keysBetween(topKey(context), null, elements.length)
  const pass = new NamePass(context.indexes.names)
  const placed = fitGroup(elements.map((element) => translateElement(element, dx, dy)), context.document.canvas)
  const added = placed.map((element, i) => ({
    ...element,
    name: pass.take(loadName(element.name, element.type)),
    id: context.newId(),
    orderKey: keys[i]!,
    locked: false
  }) as Element)
  return planned({
    changeSet: { label, elements: added.map((after) => ({ kind: "add", after })) },
    selectionAfter: { kind: "set", ids: added.map((element) => element.id) }
  })
}

export interface ViewSize {
  readonly width: number
  readonly height: number
}

export const pasteElements = (
  core: EngineCore,
  elements: ReadonlyArray<Element>,
  box: Rect,
  at: { readonly x: number; readonly y: number } | null,
  size: ViewSize,
  label = "Paste"
): boolean => {
  if (elements.length === 0 || core.mode() !== "ready") return false
  const view = core.camera
  const offset = at === null
    ? pasteOffset(box, view, size.width, size.height)
    : { dx: Math.round(view.x + at.x / view.zoom - box.x), dy: Math.round(view.y + at.y / view.zoom - box.y) }
  core.run(pasteCommand(elements, offset.dx, offset.dy, label))
  return true
}



export class Clipboard {
  #clip: Clip | null = null
  readonly #assets = new Map<string, CachedAsset>()
  #cachedBytes = 0
  readonly #token: () => string

  constructor(token: () => string) {
    this.#token = token
  }

  remember(id: string, bytes: ArrayBuffer, type: string): void {
    const old = this.#assets.get(id)
    if (old !== undefined) {
      this.#assets.delete(id)
      this.#assets.set(id, old)
      return
    }
    if (bytes.byteLength > assetLimits.cacheBytes) return
    this.#assets.set(id, { bytes, type })
    this.#cachedBytes += bytes.byteLength
    for (const [key, value] of this.#assets) {
      if (this.#cachedBytes <= assetLimits.cacheBytes) break
      this.#assets.delete(key)
      this.#cachedBytes -= value.bytes.byteLength
    }
  }

  plain(): string | null {
    return this.#clip === null ? null : this.#clip.text
  }

  owns(payload: ClipPayload): boolean {
    return this.#clip !== null && this.#clip.token === payload.token
  }

  encode(token: string, elements: ReadonlyArray<Element>, box: Rect, text: string): ClipOut {
    return encodeClip(token, elements, box, text, this.#assets)
  }

  copy(core: EngineCore): ClipOut | null {
    core.settle()
    const selection = core.session.selection
    if (selection.size === 0) return null
    const elements: Array<Element> = []
    for (const id of selection.ids) {
      const element = core.document.byId.get(id)
      if (element !== undefined) elements.push(element)
    }
    if (elements.length === 0) return null
    const rank = core.document.rank
    elements.sort((a, b) => (rank.get(a.id) ?? 0) - (rank.get(b.id) ?? 0))
    const token = this.#token()
    const box = boxOf(elements)
    const text = plainText(elements)
    this.#clip = { token, elements, box, text }
    return this.encode(token, elements, box, text)
  }

  cut(core: EngineCore): ClipOut | null {
    if (core.mode() !== "ready") return null
    const out = this.copy(core)
    if (out === null) return null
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
    return out
  }

  paste(core: EngineCore, at: { readonly x: number; readonly y: number } | null, size: ViewSize): boolean {
    const clip = this.#clip
    return clip !== null && pasteElements(core, clip.elements, clip.box, at, size)
  }

  importAssets<E>(payload: ClipPayload, put: PutAsset<E>): Effect.Effect<ReadonlyArray<Element>> {
    const carry = (id: string, asset: ClipAsset) =>
      Effect.try(() => fromBase64(asset.data)).pipe(
        Effect.flatMap((bytes) =>
          put(bytes, asset.type).pipe(Effect.tap((stored) => Effect.sync(() => this.remember(stored, bytes, asset.type))))
        ),
        Effect.map((stored) => [id, stored] as const),
        Effect.option
      )
    return Effect.forEach(Object.entries(payload.assets), ([id, asset]) => carry(id, asset)).pipe(
      Effect.map((results) => {
        const moved = new Map(results.flatMap((result) => Option.isSome(result) ? [result.value] : []))
        if (moved.size === 0) return payload.elements
        return payload.elements.map((element) => {
          if (element.type !== "image" || element.assetId === null) return element
          const next = moved.get(element.assetId)
          return next === undefined || next === element.assetId ? element : { ...element, assetId: next }
        })
      })
    )
  }
}

export class ClipboardStore extends Context.Service<ClipboardStore, Clipboard>()("mappd/Clipboard") {
  static readonly layer = Layer.effect(
    ClipboardStore,
    Effect.gen(function*() {
      const random = yield* Random.Random
      return new Clipboard(() => random.nextDoubleUnsafe().toString(36).slice(2))
    })
  )
}

export const systemClip = (core: EngineCore, clipboard: Clipboard): ClipPort => ({
  copy: () => {
    const out = clipboard.copy(core)
    if (out !== null) sendToSystem(out)
  },
  cut: () => {
    const out = clipboard.cut(core)
    if (out !== null) sendToSystem(out)
  }
})
