import { Data, Effect } from "effect"
import type { CanvasFrame, Rect } from "../domain/model.ts"
import { nextTask } from "../persistence/install.ts"
import { isImageType, readImageHeader } from "./imageHeader.ts"
import { checkImage, type HasImage, isHash, relink, sha256, type StoredImage } from "./projectFile.ts"
import { cleanName, hasNameError, nameIssues } from "../domain/names.ts"
import { isPaint, oversized, parseShape, repairShape, type Shape, type ShapeTooBig } from "./shape.ts"
import {
  clipId,
  decodeMeta,
  fontFamily,
  imageId,
  isOldShapeId,
  missingFill,
  missingStroke,
  svgFormat,
  svgNamespace,
  unescapeData
} from "./svgFormat.ts"
import { parseXml, type XmlElement } from "./xml.ts"

export class SvgImportError extends Data.TaggedError("SvgImportError")<{
  readonly reason: "foreign" | "changed" | "newer" | "too-big"
  readonly detail: string
}> {}

export const svgLimits = { fileBytes: 268_435_456, nodes: 2_000_000 } as const

export interface ParsedSvg {
  readonly name: string
  readonly canvas: CanvasFrame
  readonly shapes: ReadonlyArray<Shape>
  readonly images: ReadonlyArray<StoredImage>
  readonly repaired: number
}

const sliceSize = 2000

class Changed {
  readonly detail: string
  constructor(detail: string) {
    this.detail = detail
  }
}

const changed = (detail: string): never => {
  throw new Changed(detail)
}

const num = (text: string | undefined): number => {
  const value = Number(text)
  return text !== undefined && text !== "" && String(value) === text ? value : changed(`bad number ${text}`)
}

const flag = (text: string | undefined): boolean => text === "true" ? true : text === "false" ? false : changed(`bad flag ${text}`)

const numbers = (text: string | undefined, count: number): Array<number> => {
  const parts = (text ?? "").split(" ")
  return parts.length === count ? parts.map(num) : changed(`bad list ${text}`)
}

const rectOf = (text: string | undefined): Rect => {
  const [x, y, width, height] = numbers(text, 4) as [number, number, number, number]
  return { x, y, width, height }
}

const elements = (element: XmlElement): Array<XmlElement> =>
  element.children.flatMap((child) => typeof child === "string" ? (/^\s*$/.test(child) ? [] : changed(`text in ${element.name}`)) : [child])

const attributes = (element: XmlElement, name: string, required: ReadonlyArray<string>, optional: ReadonlyArray<string> = []): Map<string, string> => {
  if (element.name !== name) changed(`expected ${name}, found ${element.name}`)
  for (const key of required) if (!element.attributes.has(key)) changed(`${name} has no ${key}`)
  for (const key of element.attributes.keys()) if (!required.includes(key) && !optional.includes(key)) changed(`${name} has ${key}`)
  return new Map(element.attributes)
}

const exact = (element: XmlElement, name: string, expected: Readonly<Record<string, string>>): void => {
  const found = attributes(element, name, Object.keys(expected))
  for (const [key, value] of Object.entries(expected)) if (found.get(key) !== value) changed(`${name} ${key} differs`)
  if (elements(element).length > 0) changed(`${name} has children`)
}

const paint = (value: string | undefined): string => isPaint(value) ? value : changed(`bad paint ${value}`)

const nameOf = (found: Map<string, string>): string => {
  const id = found.get("id")
  const data = found.get("data-name")
  if (data !== undefined) {
    if (id !== undefined && !isOldShapeId(id)) changed("shape has id and data-name")
    return unescapeData(data) ?? changed("bad name")
  }
  if (id === undefined) return changed("shape has no name")
  if (cleanName(id) !== id || hasNameError(nameIssues(id))) changed(`bad id ${id}`)
  return id
}

const visibleOf = (found: Map<string, string>): boolean => {
  const display = found.get("display")
  return display === undefined ? true : display === "none" ? false : changed(`bad display ${display}`)
}

const turnOf = (found: Map<string, string>, box: Rect): { readonly rotation?: number } => {
  const text = found.get("transform")
  if (text === undefined) return {}
  const turn = /^rotate\((\S+) (\S+) (\S+)\)$/.exec(text) ?? changed("bad transform")
  if (turn[2] !== String(box.x + box.width / 2) || turn[3] !== String(box.y + box.height / 2)) changed("bad turn centre")
  return { rotation: num(turn[1]) }
}

const boxText = (rect: Rect): string => `${String(rect.x)} ${String(rect.y)} ${String(rect.width)} ${String(rect.height)}`

const shapeOf = (value: Record<string, unknown>, visible = true): Shape =>
  parseShape({ ...value, visible }) ?? changed(`bad ${String(value.type)}`)

const commands: Readonly<Record<string, readonly [number, number]>> = { M: [0, 2], L: [1, 2], C: [2, 6], Q: [3, 4], Z: [4, 0] }

const readPath = (d: string): { readonly tags: Array<number>; readonly coords: Array<number> } => {
  const tags: Array<number> = []
  const coords: Array<number> = []
  if (d === "") return { tags, coords }
  const tokens = d.split(" ")
  let i = 0
  while (i < tokens.length) {
    const token = tokens[i]!
    const [tag, count] = commands[token[0]!] ?? changed(`bad path command ${token}`)
    if (count === 0 && token !== "Z") changed(`bad path command ${token}`)
    const values = count === 0 ? [] : [token.slice(1), ...tokens.slice(i + 1, i + count)]
    if (values.length !== count) changed("path ends early")
    tags.push(tag)
    for (let k = 0; k < 6; k++) coords.push(k < count ? num(values[k]) : 0)
    i += Math.max(1, count)
  }
  return { tags, coords }
}

interface Reader {
  readonly images: ReadonlyMap<string, StoredImage>
  readonly clips: ReadonlyMap<string, Rect>
  texts: number
}

const readShape = (reader: Reader, element: XmlElement, next: XmlElement | undefined): { readonly shape: Shape; readonly used: number } => {
  const common = ["data-mappd-locked"]
  const painted = [...common, "fill", "stroke", "stroke-width", "data-mappd-bindable"]
  const named = ["id", "data-name"]
  const hideable = [...named, "display"]
  switch (element.name) {
    case "rect": {
      const found = attributes(element, "rect", [...painted, "x", "y", "width", "height"], [...hideable, "transform"])
      if (elements(element).length > 0) changed("rect has children")
      const rectBox = { x: num(found.get("x")), y: num(found.get("y")), width: num(found.get("width")), height: num(found.get("height")) }
      const shape = shapeOf({
        type: "rect",
        name: nameOf(found),
        locked: flag(found.get("data-mappd-locked")),
        ...rectBox,
        ...turnOf(found, rectBox),
        fill: paint(found.get("fill")),
        stroke: paint(found.get("stroke")),
        strokeWidth: num(found.get("stroke-width")),
        bindable: flag(found.get("data-mappd-bindable"))
      }, visibleOf(found))
      if (shape.type !== "rect") return changed("bad rect")
      const line = shape.stroke !== "none" && shape.strokeWidth > 0 && (shape.width === 0) !== (shape.height === 0)
      if (!line) return { shape, used: 1 }
      if (next === undefined) return changed("rect has no stroke line")
      exact(next, "line", {
        "data-mappd-role": "stroke-line",
        x1: String(shape.x),
        y1: String(shape.y),
        x2: String(shape.x + shape.width),
        y2: String(shape.y + shape.height),
        ...(found.has("transform") ? { transform: found.get("transform")! } : {}),
        stroke: shape.stroke,
        "stroke-width": String(shape.strokeWidth)
      })
      return { shape, used: 2 }
    }
    case "circle": {
      const found = attributes(element, "circle", [...painted, "cx", "cy", "r"], hideable)
      if (elements(element).length > 0) changed("circle has children")
      return {
        shape: shapeOf({
          type: "circle",
          name: nameOf(found),
          locked: flag(found.get("data-mappd-locked")),
          cx: num(found.get("cx")),
          cy: num(found.get("cy")),
          r: num(found.get("r")),
          fill: paint(found.get("fill")),
          stroke: paint(found.get("stroke")),
          strokeWidth: num(found.get("stroke-width")),
          bindable: flag(found.get("data-mappd-bindable"))
        }, visibleOf(found)),
        used: 1
      }
    }
    case "path": {
      const found = attributes(element, "path", [...painted, "d", "transform", "fill-rule", "stroke-linecap", "stroke-linejoin", "data-mappd-meta"], hideable)
      if (elements(element).length > 0) changed("path has children")
      if (found.get("fill-rule") !== "evenodd" || found.get("stroke-linecap") !== "round" || found.get("stroke-linejoin") !== "round") changed("path style differs")
      const move = /^translate\((\S+) (\S+)\)$/.exec(found.get("transform")!) ?? changed("bad transform")
      const { tags, coords } = readPath(found.get("d")!)
      const meta = decodeMeta(found.get("data-mappd-meta")!) ?? changed("bad meta")
      const shape = shapeOf({
        type: "path",
        name: nameOf(found),
        locked: flag(found.get("data-mappd-locked")),
        x: num(move[1]),
        y: num(move[2]),
        path: { tags, coords, meta },
        closed: tags.length > 0 && tags[tags.length - 1] === 4,
        fill: paint(found.get("fill")),
        stroke: paint(found.get("stroke")),
        strokeWidth: num(found.get("stroke-width")),
        bindable: flag(found.get("data-mappd-bindable"))
      }, visibleOf(found))
      if (shape.type !== "path" || shape.path.count !== tags.length) changed("path changed on read")
      return { shape, used: 1 }
    }
    case "text": {
      const found = attributes(element, "text", [...common, "clip-path", "fill", "font-size", "font-family", "xml:space", "data-mappd-box", "data-mappd-text"], [...named, "transform"])
      if (found.get("font-family") !== fontFamily || found.get("xml:space") !== "preserve") changed("text style differs")
      const box = rectOf(found.get("data-mappd-box"))
      const clip = clipId(reader.texts++)
      if (found.get("clip-path") !== `url(#${clip})`) changed("text clip differs")
      const held = reader.clips.get(clip)
      if (held === undefined || boxText(held) !== boxText(box)) changed("text clip box differs")
      for (const line of elements(element)) {
        const spans = attributes(line, "tspan", ["x", "y"])
        if (spans.get("x") !== String(box.x)) changed("tspan moved")
        num(spans.get("y"))
        if (line.children.some((child) => typeof child !== "string")) changed("tspan has children")
      }
      return {
        shape: shapeOf({
          type: "text",
          name: nameOf(found),
          locked: flag(found.get("data-mappd-locked")),
          ...box,
          ...turnOf(found, box),
          text: unescapeData(found.get("data-mappd-text")!) ?? changed("bad text"),
          fontSize: num(found.get("font-size")),
          fill: paint(found.get("fill")),
          bindable: false
        }),
        used: 1
      }
    }
    case "svg": {
      const found = attributes(element, "svg", [...common, "x", "y", "width", "height", "viewBox", "preserveAspectRatio", "data-mappd-crop", "data-mappd-asset"], [...named, "transform"])
      const asset = found.get("data-mappd-asset")!
      const image = reader.images.get(asset) ?? changed("image has no data")
      const header = readImageHeader(image.bytes)!
      const crop = rectOf(found.get("data-mappd-crop"))
      const view = {
        x: crop.x * header.width,
        y: crop.y * header.height,
        width: Math.max(1, crop.width * header.width),
        height: Math.max(1, crop.height * header.height)
      }
      if (found.get("preserveAspectRatio") !== "none" || found.get("viewBox") !== boxText(view)) changed("image view differs")
      const children = elements(element)
      if (children.length !== 1) changed("image wraps more than one node")
      exact(children[0]!, "use", { href: `#${imageId(asset)}` })
      const imageBox = { x: num(found.get("x")), y: num(found.get("y")), width: num(found.get("width")), height: num(found.get("height")) }
      return {
        shape: shapeOf({
          type: "image",
          name: nameOf(found),
          locked: flag(found.get("data-mappd-locked")),
          ...imageBox,
          ...turnOf(found, imageBox),
          assetId: asset,
          crop,
          bindable: false
        }),
        used: 1
      }
    }
    case "g": {
      const found = attributes(element, "g", [...common, "data-mappd-role", "data-mappd-box", "data-mappd-crop", "data-mappd-asset"], [...named, "transform"])
      if (found.get("data-mappd-role") !== "missing-image") changed("unknown group")
      const box = rectOf(found.get("data-mappd-box"))
      const asset = found.get("data-mappd-asset")!
      if (asset !== "" && !isHash(asset)) changed("bad asset")
      const children = elements(element)
      if (children.length !== 2) changed("missing image changed")
      const x1 = String(box.x + box.width)
      const y1 = String(box.y + box.height)
      exact(children[0]!, "rect", { x: String(box.x), y: String(box.y), width: String(box.width), height: String(box.height), fill: missingFill })
      exact(children[1]!, "path", {
        d: `M${box.x} ${box.y} L${x1} ${y1} M${x1} ${box.y} L${box.x} ${y1}`,
        fill: "none",
        stroke: missingStroke,
        "stroke-width": "1",
        "vector-effect": "non-scaling-stroke"
      })
      return {
        shape: shapeOf({
          type: "image",
          name: nameOf(found),
          locked: flag(found.get("data-mappd-locked")),
          ...box,
          ...turnOf(found, box),
          assetId: asset === "" ? null : asset,
          crop: rectOf(found.get("data-mappd-crop")),
          bindable: false
        }),
        used: 1
      }
    }
    default:
      return changed(`unknown element ${element.name}`)
  }
}

const dataUrl = /^data:(image\/(?:png|jpeg|gif|webp|svg\+xml));base64,([A-Za-z0-9+/]*={0,2})$/

const unbase64 = (text: string): Uint8Array<ArrayBuffer> => {
  const binary = atob(text)
  const out = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i)
  return out
}

interface Defs {
  readonly images: ReadonlyArray<StoredImage>
  readonly clips: ReadonlyMap<string, Rect>
}

const readDefs = (defs: XmlElement | undefined): Defs => {
  const images = new Map<string, StoredImage>()
  const clips = new Map<string, Rect>()
  if (defs === undefined) return { images: [], clips }
  attributes(defs, "defs", [])
  for (const child of elements(defs)) {
    if (child.name === "clipPath") {
      const id = attributes(child, "clipPath", ["id"]).get("id")!
      const rects = elements(child)
      if (rects.length !== 1 || clips.has(id)) changed("bad clip")
      const rect = attributes(rects[0]!, "rect", ["x", "y", "width", "height"])
      if (elements(rects[0]!).length > 0) changed("clip rect has children")
      clips.set(id, { x: num(rect.get("x")), y: num(rect.get("y")), width: num(rect.get("width")), height: num(rect.get("height")) })
      continue
    }
    const found = attributes(child, "image", ["id", "width", "height", "href"])
    if (elements(child).length > 0) changed("image def has children")
    const hash = /^mappd-img-([0-9a-f]{64})$/.exec(found.get("id")!)?.[1] ?? changed("bad image id")
    const url = dataUrl.exec(found.get("href")!) ?? changed("image is not inline data")
    const type = url[1]
    if (!isImageType(type) || images.has(hash)) return changed("bad image def")
    let bytes: Uint8Array<ArrayBuffer>
    try {
      bytes = unbase64(url[2]!)
    } catch {
      return changed("bad base64")
    }
    const header = readImageHeader(bytes)
    if (header === null || checkImage(bytes, type) !== null) return changed("bad image data")
    if (found.get("width") !== String(header.width) || found.get("height") !== String(header.height)) changed("image size differs")
    images.set(hash, { hash, type, bytes })
  }
  return { images: [...images.values()], clips }
}

const readRoot = (root: XmlElement): { readonly name: string; readonly canvas: CanvasFrame } => {
  const format = root.attributes.get("data-mappd-format")
  if (root.name !== "svg" || format === undefined) throw new SvgImportError({ reason: "foreign", detail: "no mappd header" })
  if (/^[0-9]+$/.test(format) && Number(format) > svgFormat) throw new SvgImportError({ reason: "newer", detail: `format ${format}` })
  const found = attributes(root, "svg", ["xmlns", "viewBox", "width", "height", "data-mappd-format", "data-mappd-name", "data-mappd-canvas"])
  if (format !== String(svgFormat) || found.get("xmlns") !== svgNamespace) changed("bad header")
  const view = rectOf(found.get("viewBox"))
  if (found.get("width") !== String(view.width) || found.get("height") !== String(view.height)) changed("bad size")
  const parts = found.get("data-mappd-canvas")!.split(" ")
  if (parts.length !== 5) changed("bad canvas")
  const canvas = { ...rectOf(parts.slice(0, 4).join(" ")), color: paint(parts[4]) }
  if (canvas.width < 0 || canvas.height < 0) changed("bad canvas")
  return { name: unescapeData(found.get("data-mappd-name")!) ?? changed("bad name"), canvas }
}

const guard = <A>(run: () => A): Effect.Effect<A, SvgImportError> =>
  Effect.try({
    try: run,
    catch: (error) =>
      error instanceof SvgImportError ? error : new SvgImportError({ reason: "changed", detail: error instanceof Changed ? error.detail : String(error) })
  })

export const parseSvg = <E>(bytes: Uint8Array, hasImage: HasImage<E>): Effect.Effect<ParsedSvg, SvgImportError | ShapeTooBig | E> =>
  Effect.gen(function*() {
    if (bytes.length > svgLimits.fileBytes) return yield* new SvgImportError({ reason: "too-big", detail: `${bytes.length} bytes` })
    const text = yield* Effect.try({
      try: () => new TextDecoder("utf-8", { fatal: true }).decode(bytes),
      catch: () => new SvgImportError({ reason: "foreign", detail: "not UTF-8 text" })
    })
    const root = yield* parseXml(text, svgLimits.nodes).pipe(
      Effect.mapError((error) => new SvgImportError({ reason: error.reason === "too-many" ? "too-big" : "foreign", detail: error.detail }))
    )
    const header = yield* guard(() => readRoot(root))
    const children = yield* guard(() => elements(root))
    let at = 0
    const defs = children[0]?.name === "defs" ? children[at++] : undefined
    const { images, clips } = yield* guard(() => readDefs(defs))
    for (const image of images) {
      if ((yield* sha256(image.bytes)) !== image.hash) return yield* new SvgImportError({ reason: "changed", detail: "image hash differs" })
    }
    const first = children[at]
    if (first !== undefined && first.attributes.get("data-mappd-role") === "background") {
      yield* guard(() =>
        exact(first, "rect", {
          "data-mappd-role": "background",
          x: String(header.canvas.x),
          y: String(header.canvas.y),
          width: String(header.canvas.width),
          height: String(header.canvas.height),
          fill: header.canvas.color
        })
      )
      at++
    }
    const reader: Reader = { images: new Map(images.map((image) => [image.hash, image])), clips, texts: 0 }
    const shapes: Array<Shape> = []
    let repaired = 0
    let slice = 0
    while (at < children.length) {
      if (++slice % sliceSize === 0) yield* nextTask
      const element = children[at]!
      const read = yield* guard(() => readShape(reader, element, children[at + 1]))
      at += read.used
      const fixed = repairShape(read.shape)
      const big = oversized(fixed.shape)
      if (big !== null) return yield* big
      repaired += fixed.repaired
      shapes.push(fixed.shape)
    }
    if (reader.texts !== clips.size) return yield* new SvgImportError({ reason: "changed", detail: "extra clips" })
    const linked = yield* relink(shapes, new Set(images.map((image) => image.hash)), hasImage)
    return { ...header, shapes: linked, images, repaired }
  })
