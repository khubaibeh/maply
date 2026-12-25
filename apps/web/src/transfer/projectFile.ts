import { Data, Effect } from "effect"
import type { CanvasFrame, Element, NameGrid, View } from "../domain/model.ts"
import { sequentialKeys } from "../domain/order.ts"
import { coerceGrid, type GridNotice, type NormalGrid } from "../domain/grid.ts"
import type { DocumentRead, LoadedProject } from "../engine/document.ts"
import { nextTask } from "../persistence/install.ts"
import { type ImageType, imagePixelLimit, isImageType, readImageHeader } from "./imageHeader.ts"
import {
  encodeShape,
  isNumber,
  isPaint,
  isRecord,
  isRect,
  nameMissing,
  oversized,
  parseShape,
  repairShape,
  type Shape,
  turnedShape,
  type ShapeTooBig
} from "./shape.ts"
import { type Bytes, openZip, readEntry, writeZip, type ZipError, type ZipLimits } from "./zip.ts"

export const projectFormat = 2

export const plainProjectFormat = 1

const projectKind = "mappd-project"

const appBuild = "mappd-web"

const manifestName = "mappd.json"

const elementsName = "elements.jsonl"

const assetName = (hash: string): string => `assets/${hash}`

const sliceSize = 2000

export const projectLimits: ZipLimits = {
  fileBytes: 1_073_741_824,
  entries: 100_000,
  entryBytes: 536_870_912,
  totalBytes: 2_147_483_648
}

export class ProjectFileError extends Data.TaggedError("ProjectFileError")<{
  readonly reason: "not-project" | "newer" | "broken" | "too-big"
  readonly detail: string
}> {}

export interface ProjectSnapshot {
  readonly name: string
  readonly canvas: CanvasFrame
  readonly grid: NameGrid
  readonly camera: View | null
  readonly shapes: ReadonlyArray<Shape>
}

export const snapshotProject = (document: DocumentRead, camera: View | null): ProjectSnapshot => {
  const shapes: Array<Element> = []
  for (const id of document.order) {
    const element = document.byId.get(id)
    if (element !== undefined) shapes.push(element)
  }
  return { name: document.name, canvas: document.canvas, grid: document.grid, camera, shapes }
}

export interface StoredImage {
  readonly hash: string
  readonly type: ImageType
  readonly bytes: Bytes
}

export type ReadImage<E> = (hash: string) => Effect.Effect<{ readonly bytes: ArrayBuffer } | null, E>

export interface WrittenProject {
  readonly blob: Blob
  readonly missing: ReadonlyArray<string>
}

const encoder = new TextEncoder()

const imageHashes = (shapes: ReadonlyArray<Shape>): Array<string> => {
  const seen = new Set<string>()
  for (const shape of shapes) if (shape.type === "image" && shape.assetId !== null) seen.add(shape.assetId)
  return [...seen]
}

export const collectImages = <E>(shapes: ReadonlyArray<Shape>, readImage: ReadImage<E>) =>
  Effect.gen(function*() {
    const images: Array<StoredImage> = []
    const lost = new Set<string>()
    for (const hash of imageHashes(shapes)) {
      const record = yield* readImage(hash)
      const bytes = record === null ? null : new Uint8Array(record.bytes)
      const header = bytes === null ? null : readImageHeader(bytes)
      if (bytes === null || header === null) lost.add(hash)
      else images.push({ hash, type: header.type, bytes })
    }
    const missing = shapes.flatMap((shape) => shape.type === "image" && shape.assetId !== null && lost.has(shape.assetId) ? [shape.name] : [])
    return { images, missing }
  })

const encodeLines = (shapes: ReadonlyArray<Shape>) =>
  Effect.gen(function*() {
    const parts: Array<Bytes> = []
    for (let start = 0; start < shapes.length; start += sliceSize) {
      if (start > 0) yield* nextTask
      let text = ""
      for (let i = start; i < Math.min(shapes.length, start + sliceSize); i++) text += `${JSON.stringify(encodeShape(shapes[i]!))}\n`
      parts.push(encoder.encode(text))
    }
    return parts
  })

export const writeProjectFile = <E>(snapshot: ProjectSnapshot, readImage: ReadImage<E>): Effect.Effect<WrittenProject, E | ZipError> =>
  Effect.gen(function*() {
    const lines = yield* encodeLines(snapshot.shapes)
    const { images, missing } = yield* collectImages(snapshot.shapes, readImage)
    const manifest = {
      kind: projectKind,
      format: snapshot.shapes.some(turnedShape) ? projectFormat : plainProjectFormat,
      app: appBuild,
      name: snapshot.name,
      canvas: snapshot.canvas,
      grid: snapshot.grid,
      ...(snapshot.camera === null ? {} : { camera: snapshot.camera }),
      shapes: snapshot.shapes.length,
      images: images.map((image) => ({ hash: image.hash, type: image.type, bytes: image.bytes.length }))
    }
    const blob = yield* writeZip([
      { name: manifestName, parts: [encoder.encode(JSON.stringify(manifest))], method: "deflate" },
      { name: elementsName, parts: lines, method: "deflate" },
      ...images.map((image) => ({ name: assetName(image.hash), parts: [image.bytes], method: "store" as const }))
    ])
    return { blob, missing }
  })

export const fileStem = (name: string): string => {
  const stem = name.replace(/[^A-Za-z0-9_-]+/g, "_")
  return /^_*$/.test(stem) ? "mappd-project" : stem
}

interface Manifest {
  readonly name: string
  readonly canvas: CanvasFrame
  readonly grid: NameGrid
  readonly gridNotices: ReadonlyArray<GridNotice>
  readonly camera: View | null
  readonly shapes: number
  readonly images: ReadonlyArray<{ readonly hash: string; readonly type: ImageType; readonly bytes: number }>
}

const broken = (detail: string) => new ProjectFileError({ reason: "broken", detail })

const isCanvas = (value: unknown): value is CanvasFrame => isRect(value) && isRecord(value) && isPaint(value.color)

const isView = (value: unknown): value is View => isRecord(value) && isNumber(value.x) && isNumber(value.y) && isNumber(value.zoom) && value.zoom > 0

export const isHash = (value: unknown): value is string => typeof value === "string" && /^[0-9a-f]{64}$/.test(value)

const isImageEntry = (value: unknown): value is Manifest["images"][number] =>
  isRecord(value) && isHash(value.hash) && isImageType(value.type) && Number.isSafeInteger(value.bytes) && (value.bytes as number) >= 0

const gridOf = (normal: NormalGrid) => ({ grid: normal.grid, gridNotices: normal.notices })

const parseManifest = (value: unknown): Effect.Effect<Manifest, ProjectFileError> => {
  if (!isRecord(value) || value.kind !== projectKind) return Effect.fail(new ProjectFileError({ reason: "not-project", detail: "no mappd header" }))
  if (!Number.isSafeInteger(value.format) || (value.format as number) < 1) return Effect.fail(broken("bad format"))
  if ((value.format as number) > projectFormat) return Effect.fail(new ProjectFileError({ reason: "newer", detail: `format ${value.format}` }))
  const { name, canvas, grid, camera, shapes, images } = value
  if (typeof name !== "string" || !isCanvas(canvas)) return Effect.fail(broken("bad header"))
  if (camera !== undefined && !isView(camera)) return Effect.fail(broken("bad camera"))
  if (!Number.isSafeInteger(shapes) || (shapes as number) < 0 || !Array.isArray(images) || !images.every(isImageEntry)) {
    return Effect.fail(broken("bad header"))
  }
  return Effect.succeed({
    name,
    canvas: { x: canvas.x, y: canvas.y, width: canvas.width, height: canvas.height, color: canvas.color },
    ...gridOf(coerceGrid(grid)),
    camera: camera === undefined ? null : { x: camera.x, y: camera.y, zoom: camera.zoom },
    shapes: shapes as number,
    images
  })
}

const parseJson = (bytes: Bytes, what: string): Effect.Effect<unknown, ProjectFileError> =>
  Effect.try({
    try: () => JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)) as unknown,
    catch: () => broken(`${what} is not JSON`)
  })

const fromZip = (error: ZipError): ProjectFileError =>
  error.reason === "not-zip"
    ? new ProjectFileError({ reason: "not-project", detail: error.detail })
    : error.reason === "too-big" || error.reason === "too-many"
    ? new ProjectFileError({ reason: "too-big", detail: error.detail })
    : broken(`${error.reason}: ${error.detail}`)

export const sha256 = (bytes: Bytes): Effect.Effect<string> =>
  Effect.promise(() => crypto.subtle.digest("SHA-256", bytes)).pipe(
    Effect.map((digest) => Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join(""))
  )

export const checkImage = (bytes: Bytes, type: ImageType | null): string | null => {
  const header = readImageHeader(bytes)
  if (header === null || (type !== null && header.type !== type)) return "is not the image type it claims"
  if (header.width * header.height > imagePixelLimit) return `is ${header.width}×${header.height} pixels`
  return null
}

const decodeText = (bytes: Bytes) =>
  Effect.try({ try: () => new TextDecoder("utf-8", { fatal: true }).decode(bytes), catch: () => broken("shapes are not text") })

const lineCount = (text: string): number => {
  let count = 0
  for (let at = text.indexOf("\n"); at !== -1; at = text.indexOf("\n", at + 1)) count++
  return text.length === 0 || text.endsWith("\n") ? count : count + 1
}

const parseLines = (text: string, count: number) =>
  Effect.gen(function*() {
    const lines = lineCount(text)
    if (lines !== count) return yield* broken(`${lines} shapes, header says ${count}`)
    const keys = sequentialKeys(count)
    const elements: Array<Element> = []
    let repaired = 0
    let start = 0
    for (let i = 0; i < count; i++) {
      if (i > 0 && i % sliceSize === 0) yield* nextTask
      const end = text.indexOf("\n", start)
      const line = text.slice(start, end === -1 ? text.length : end)
      start = end + 1
      let value: unknown
      try {
        value = JSON.parse(line)
      } catch {
        return yield* broken(`shape ${i + 1} is not JSON`)
      }
      const shape = parseShape(value)
      if (shape === null) return yield* broken(`shape ${i + 1} is not valid`)
      const fixed = repairShape(shape)
      const big = oversized(fixed.shape)
      if (big !== null) return yield* big
      repaired += fixed.repaired
      elements.push({ ...fixed.shape, id: `e${i}`, orderKey: keys[i]! })
    }
    const named = nameMissing(elements)
    return { elements: named.shapes, repaired, named: named.named }
  })

export interface ParsedProject {
  readonly project: LoadedProject
  readonly camera: View | null
  readonly images: ReadonlyArray<StoredImage>
  readonly repaired: number
  readonly named: number
  readonly gridNotices: ReadonlyArray<GridNotice>
}

export type HasImage<E> = (hash: string) => Effect.Effect<boolean, E>

export const withIds = (shapes: ReadonlyArray<Shape>): Array<Element> => {
  const keys = sequentialKeys(shapes.length)
  return shapes.map((shape, i) => ({ ...shape, id: `e${i}`, orderKey: keys[i]! }))
}

export const relink = <S extends Shape, E>(shapes: ReadonlyArray<S>, held: ReadonlySet<string>, hasImage: HasImage<E>) =>
  Effect.gen(function*() {
    const kept = new Set(held)
    for (const hash of imageHashes(shapes)) if (!kept.has(hash) && (yield* hasImage(hash))) kept.add(hash)
    return shapes.map((shape) => shape.type === "image" && shape.assetId !== null && !kept.has(shape.assetId) ? { ...shape, assetId: null } : shape)
  })

export const parseProjectFile = <E>(
  bytes: Bytes,
  hasImage: HasImage<E>
): Effect.Effect<ParsedProject, ProjectFileError | ShapeTooBig | E> =>
  Effect.gen(function*() {
    const archive = yield* openZip(bytes, projectLimits).pipe(Effect.mapError(fromZip))
    const read = (name: string) =>
      Effect.gen(function*() {
        const entry = archive.entries.get(name)
        if (entry === undefined) return yield* broken(`${name} is missing`)
        return yield* readEntry(archive, entry).pipe(Effect.mapError(fromZip))
      })
    const manifestEntry = archive.entries.get(manifestName)
    if (manifestEntry === undefined) return yield* new ProjectFileError({ reason: "not-project", detail: `no ${manifestName}` })
    const manifest = yield* parseManifest(yield* parseJson(yield* read(manifestName), manifestName))
    const images: Array<StoredImage> = []
    for (const image of manifest.images) {
      const data = (yield* read(assetName(image.hash))).slice()
      if (data.length !== image.bytes) return yield* broken(`${image.hash} has the wrong size`)
      if ((yield* sha256(data)) !== image.hash) return yield* broken(`${image.hash} has the wrong hash`)
      const problem = checkImage(data, image.type)
      if (problem !== null) return yield* broken(`${image.hash} ${problem}`)
      images.push({ hash: image.hash, type: image.type, bytes: data })
    }
    const text = yield* decodeText(yield* read(elementsName))
    const { elements, repaired, named } = yield* parseLines(text, manifest.shapes)
    const linked = yield* relink(elements, new Set(images.map((image) => image.hash)), hasImage)
    return {
      project: { name: manifest.name, canvas: manifest.canvas, grid: manifest.grid, elements: linked },
      camera: manifest.camera,
      images,
      repaired,
      named,
      gridNotices: manifest.gridNotices
    }
  })
