import { Effect } from "effect"
import { unionOf } from "../domain/bounds.ts"
import { paintBounds } from "../domain/geometry.ts"
import type { CanvasFrame, Element, Rect } from "../domain/model.ts"
import { nextTask } from "../persistence/install.ts"
import { readImageHeader } from "./imageHeader.ts"
import { collectImages, type ReadImage, type StoredImage } from "./projectFile.ts"
import { pathJson, type Shape } from "./shape.ts"
import {
  attribute,
  clipId,
  content,
  encodeMeta,
  escapeData,
  fontFamily,
  imageId,
  isSafeId,
  lineStep,
  missingFill,
  missingStroke,
  shapeId,
  svgFormat,
  svgNamespace
} from "./svgFormat.ts"

export interface TextMeasure {
  readonly lines: (text: string, width: number, fontSize: number) => ReadonlyArray<string>
  readonly ascent: number
}

export type SvgBackground = "canvas" | "transparent"

export interface SvgInput {
  readonly name: string
  readonly canvas: CanvasFrame
  readonly shapes: ReadonlyArray<Shape>
  readonly area: Rect
  readonly background: SvgBackground
}

const sliceSize = 2000

const n = String

const box = (rect: Rect): string => `${n(rect.x)} ${n(rect.y)} ${n(rect.width)} ${n(rect.height)}`

export const contentArea = (shapes: ReadonlyArray<Element>): Rect | null => {
  const out = new Float64Array(4)
  const rects: Array<Rect> = []
  for (const shape of shapes) {
    if (!shape.visible) continue
    paintBounds(shape, out, 0)
    rects.push({ x: out[0]!, y: out[1]!, width: out[2]! - out[0]!, height: out[3]! - out[1]! })
  }
  return unionOf(rects)
}

const base64 = (bytes: Uint8Array): string => {
  const chunks: Array<string> = []
  for (let at = 0; at < bytes.length; at += 32_766) chunks.push(String.fromCharCode(...bytes.subarray(at, at + 32_766)))
  return btoa(chunks.join(""))
}

const paint = (shape: { readonly fill: string; readonly stroke: string; readonly strokeWidth: number }): string =>
  ` fill="${shape.fill}" stroke="${shape.stroke}" stroke-width="${n(shape.strokeWidth)}"`

const flags = (shape: Shape): string =>
  ` data-mappd-locked="${shape.locked}"${shape.type === "rect" || shape.type === "circle" || shape.type === "path" ? ` data-mappd-bindable="${shape.bindable}"` : ""}`

const pathData = (tags: ReadonlyArray<number>, coords: ReadonlyArray<number>): string => {
  const out: Array<string> = []
  for (let i = 0; i < tags.length; i++) {
    const o = i * 6
    const c = (k: number) => n(coords[o + k]!)
    switch (tags[i]) {
      case 0:
        out.push(`M${c(0)} ${c(1)}`)
        break
      case 1:
        out.push(`L${c(0)} ${c(1)}`)
        break
      case 2:
        out.push(`C${c(0)} ${c(1)} ${c(2)} ${c(3)} ${c(4)} ${c(5)}`)
        break
      case 3:
        out.push(`Q${c(0)} ${c(1)} ${c(2)} ${c(3)}`)
        break
      default:
        out.push("Z")
    }
  }
  return out.join(" ")
}

interface Writer {
  readonly measure: TextMeasure
  readonly images: ReadonlyMap<string, StoredImage>
  readonly used: Set<string>
  texts: number
}

const identity = (writer: Writer, shape: Shape, index: number): string => {
  if (isSafeId(shape.name) && !writer.used.has(shape.name)) {
    writer.used.add(shape.name)
    return ` id="${shape.name}"`
  }
  return ` id="${shapeId(index)}" data-name="${attribute(escapeData(shape.name))}"`
}

const textBody = (writer: Writer, shape: Extract<Shape, { type: "text" }>): string => {
  if (shape.text === "") return ""
  const lines = writer.measure.lines(shape.text, shape.width, shape.fontSize)
  const step = shape.fontSize * lineStep
  const lift = shape.fontSize * writer.measure.ascent
  let out = ""
  for (let i = 0; i < lines.length; i++) {
    const y = shape.y + i * step
    if (y > shape.y + shape.height) break
    out += `<tspan x="${n(shape.x)}" y="${n(y + lift)}">${content(lines[i]!)}</tspan>`
  }
  return out
}

export const turnText = (shape: { readonly x: number; readonly y: number; readonly width: number; readonly height: number; readonly rotation?: number }): string =>
  shape.rotation === undefined ? "" : ` transform="rotate(${n(shape.rotation)} ${n(shape.x + shape.width / 2)} ${n(shape.y + shape.height / 2)})"`

const shapeSvg = (writer: Writer, shape: Shape, index: number): string => {
  const id = identity(writer, shape, index)
  switch (shape.type) {
    case "rect": {
      const turn = turnText(shape)
      const rect = `<rect${id} x="${n(shape.x)}" y="${n(shape.y)}" width="${n(shape.width)}" height="${n(shape.height)}"${turn}${paint(shape)}${flags(shape)}/>`
      const line = shape.stroke !== "none" && shape.strokeWidth > 0 && (shape.width === 0) !== (shape.height === 0)
      if (!line) return rect
      return `${rect}<line data-mappd-role="stroke-line" x1="${n(shape.x)}" y1="${n(shape.y)}" x2="${n(shape.x + shape.width)}" y2="${n(shape.y + shape.height)}"${turn} stroke="${shape.stroke}" stroke-width="${n(shape.strokeWidth)}"/>`
    }
    case "circle":
      return `<circle${id} cx="${n(shape.cx)}" cy="${n(shape.cy)}" r="${n(shape.r)}"${paint(shape)}${flags(shape)}/>`
    case "path": {
      const { path } = pathJson(shape.path, shape.closed)
      return `<path${id} d="${pathData(path.tags, path.coords)}" transform="translate(${n(shape.x)} ${n(shape.y)})" fill-rule="evenodd" stroke-linecap="round" stroke-linejoin="round"${paint(shape)} data-mappd-meta="${encodeMeta(path.meta)}"${flags(shape)}/>`
    }
    case "text": {
      const clip = clipId(writer.texts++)
      return `<text${id}${turnText(shape)} clip-path="url(#${clip})" fill="${shape.fill}" font-size="${n(shape.fontSize)}" font-family="${fontFamily}" xml:space="preserve" data-mappd-box="${box(shape)}" data-mappd-text="${attribute(escapeData(shape.text))}"${flags(shape)}>${textBody(writer, shape)}</text>`
    }
    case "image": {
      const crop = ` data-mappd-crop="${box(shape.crop)}" data-mappd-asset="${shape.assetId ?? ""}"${flags(shape)}`
      const image = shape.assetId === null ? undefined : writer.images.get(shape.assetId)
      const header = image === undefined ? null : readImageHeader(image.bytes)
      if (image === undefined || header === null) {
        const x1 = n(shape.x + shape.width)
        const y1 = n(shape.y + shape.height)
        return `<g${id}${turnText(shape)} data-mappd-role="missing-image" data-mappd-box="${box(shape)}"${crop}><rect x="${n(shape.x)}" y="${n(shape.y)}" width="${n(shape.width)}" height="${n(shape.height)}" fill="${missingFill}"/><path d="M${n(shape.x)} ${n(shape.y)} L${x1} ${y1} M${x1} ${n(shape.y)} L${n(shape.x)} ${y1}" fill="none" stroke="${missingStroke}" stroke-width="1" vector-effect="non-scaling-stroke"/></g>`
      }
      const view = {
        x: shape.crop.x * header.width,
        y: shape.crop.y * header.height,
        width: Math.max(1, shape.crop.width * header.width),
        height: Math.max(1, shape.crop.height * header.height)
      }
      return `<svg${id} x="${n(shape.x)}" y="${n(shape.y)}" width="${n(shape.width)}" height="${n(shape.height)}"${turnText(shape)} viewBox="${box(view)}" preserveAspectRatio="none"${crop}><use href="#${imageId(image.hash)}"/></svg>`
    }
  }
}

const defs = (shapes: ReadonlyArray<Shape>, images: ReadonlyArray<StoredImage>): string => {
  let out = ""
  for (const image of images) {
    const header = readImageHeader(image.bytes)
    if (header === null) continue
    out += `<image id="${imageId(image.hash)}" width="${n(header.width)}" height="${n(header.height)}" href="data:${image.type};base64,${base64(image.bytes)}"/>`
  }
  let texts = 0
  for (const shape of shapes) {
    if (shape.type === "text") out += `<clipPath id="${clipId(texts++)}"><rect x="${n(shape.x)}" y="${n(shape.y)}" width="${n(shape.width)}" height="${n(shape.height)}"/></clipPath>`
  }
  return out === "" ? "" : `<defs>${out}</defs>`
}

const area = (rect: Rect): Rect => ({ x: rect.x, y: rect.y, width: Math.max(1, rect.width), height: Math.max(1, rect.height) })

export const writeSvg = (input: SvgInput, images: ReadonlyArray<StoredImage>, measure: TextMeasure): Effect.Effect<Blob> =>
  Effect.gen(function*() {
    const shapes = input.shapes.filter((shape) => shape.visible)
    const view = area(input.area)
    const parts: Array<string> = [
      `<?xml version="1.0" encoding="UTF-8"?>\n<svg xmlns="${svgNamespace}" viewBox="${box(view)}" width="${n(view.width)}" height="${n(view.height)}" data-mappd-format="${svgFormat}" data-mappd-name="${attribute(escapeData(input.name))}" data-mappd-canvas="${box(input.canvas)} ${input.canvas.color}">`,
      defs(shapes, images)
    ]
    if (input.background === "canvas" && input.canvas.color !== "none") {
      parts.push(`<rect data-mappd-role="background" x="${n(input.canvas.x)}" y="${n(input.canvas.y)}" width="${n(input.canvas.width)}" height="${n(input.canvas.height)}" fill="${input.canvas.color}"/>`)
    }
    const writer: Writer = { measure, images: new Map(images.map((image) => [image.hash, image])), used: new Set(), texts: 0 }
    for (let start = 0; start < shapes.length; start += sliceSize) {
      if (start > 0) yield* nextTask
      let chunk = ""
      for (let i = start; i < Math.min(shapes.length, start + sliceSize); i++) chunk += shapeSvg(writer, shapes[i]!, i)
      parts.push(chunk)
    }
    parts.push("</svg>\n")
    return new Blob(parts, { type: "image/svg+xml" })
  })

export const exportSvg = <E>(input: SvgInput, readImage: ReadImage<E>, measure: TextMeasure) =>
  Effect.gen(function*() {
    const visible = input.shapes.filter((shape) => shape.visible)
    const { images, missing } = yield* collectImages(visible, readImage)
    const blob = yield* writeSvg({ ...input, shapes: visible }, images, measure)
    return { blob, missing }
  })
