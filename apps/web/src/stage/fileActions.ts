import { HtmlFiles } from "@effect/ui/html"
import { Effect, Schema } from "effect"
import type { Element, Point, Rect } from "../domain/model.ts"
import type { EngineCore } from "../engine/engine.ts"
import type { PersistenceClient } from "../persistence/service.ts"
import { browserMeasure } from "../transfer/measure.ts"
import { fileStem, snapshotProject, withIds, writeProjectFile } from "../transfer/projectFile.ts"
import { contentArea, exportSvg } from "../transfer/svgExport.ts"
import { parseSvg } from "../transfer/svgImport.ts"
import { missingImagesText, repairNotice, savedText, transferText } from "../ui/text.ts"
import { pasteElements, type ViewSize } from "./input/clipboard.ts"

export const ExportArea = Schema.Literals(["canvas", "selection", "content"])
export type ExportArea = typeof ExportArea.Type

export const FileRequest = Schema.Struct({
  kind: Schema.Literals(["import-svg", "download", "export-svg"]),
  area: ExportArea,
  transparent: Schema.Boolean,
  id: Schema.Number
})
export type FileRequest = typeof FileRequest.Type

export interface FileDeps {
  readonly core: EngineCore
  readonly persistence: PersistenceClient
  readonly notice: (text: string) => void
  readonly viewSize: () => ViewSize
  readonly settle: () => void
  readonly remember: (id: string, bytes: ArrayBuffer, type: string) => void
}

interface WritableFile {
  write(data: Blob): Promise<void>
  close(): Promise<void>
}

interface SaveHandle {
  createWritable(): Promise<WritableFile>
}

type SavePicker = (options: {
  readonly suggestedName: string
  readonly types: ReadonlyArray<{ readonly description: string; readonly accept: Record<string, ReadonlyArray<string>> }>
}) => Promise<SaveHandle>

type SaveTarget = { readonly kind: "picker"; readonly handle: SaveHandle } | { readonly kind: "download" } | { readonly kind: "cancelled" }

const chooseTarget = (name: string, description: string, type: string, extension: string): Effect.Effect<SaveTarget> =>
  Effect.suspend(() => {
    const picker = (globalThis as { showSaveFilePicker?: SavePicker }).showSaveFilePicker
    if (typeof picker !== "function") return Effect.succeed({ kind: "download" } as const)
    return Effect.tryPromise(() => picker({ suggestedName: name, types: [{ description, accept: { [type]: [extension] } }] })).pipe(
      Effect.map((handle): SaveTarget => ({ kind: "picker", handle })),
      Effect.catch((error) =>
        Effect.succeed<SaveTarget>(error.cause instanceof DOMException && error.cause.name === "AbortError" ? { kind: "cancelled" } : { kind: "download" })
      )
    )
  })

const save = (target: SaveTarget, blob: Blob, name: string): Effect.Effect<"picker" | "download"> => {
  if (target.kind === "picker") {
    return Effect.tryPromise(async () => {
      const writable = await target.handle.createWritable()
      await writable.write(blob)
      await writable.close()
    }).pipe(
      Effect.as("picker" as const),
      Effect.catch(() => HtmlFiles.download(new File([blob], name, { type: blob.type })).pipe(Effect.as("download" as const)))
    )
  }
  return HtmlFiles.download(new File([blob], name, { type: blob.type })).pipe(Effect.as("download" as const))
}

const selectionArea = (core: EngineCore): Rect | null => {
  const box = core.view().selection.box
  return box === null || box.width <= 0 || box.height <= 0 ? null : box
}

const elementsOf = (core: EngineCore): Array<Element> => {
  const out: Array<Element> = []
  for (const id of core.document.order) {
    const element = core.document.byId.get(id)
    if (element !== undefined) out.push(element)
  }
  return out
}

const areaOf = (core: EngineCore, area: ExportArea): Rect => {
  const canvas = core.document.canvas
  if (area === "selection") return selectionArea(core) ?? canvas
  if (area === "content") return contentArea(elementsOf(core)) ?? canvas
  return canvas
}

const report = (deps: FileDeps, saved: string, missing: ReadonlyArray<string>): void => {
  const lost = missingImagesText(missing)
  deps.notice(lost === null ? saved : `${saved} ${lost}`)
}

export const downloadProject = (deps: FileDeps): Effect.Effect<void> =>
  Effect.gen(function*() {
    const name = `${fileStem(deps.core.document.name)}.mappd`
    const target = yield* chooseTarget(name, "mappd project", "application/zip", ".mappd")
    if (target.kind === "cancelled") return
    deps.settle()
    const snapshot = snapshotProject(deps.core.document, deps.core.camera)
    const written = yield* writeProjectFile(snapshot, deps.persistence.getBlob)
    const kind = yield* save(target, written.blob, name)
    report(deps, savedText(kind, name), written.missing)
  }).pipe(Effect.catch((error) => Effect.sync(() => deps.notice(transferText(error)))))

export const downloadSvg = (deps: FileDeps, request: FileRequest): Effect.Effect<void> =>
  Effect.gen(function*() {
    const name = `${fileStem(deps.core.document.name)}.svg`
    const target = yield* chooseTarget(name, "SVG image", "image/svg+xml", ".svg")
    if (target.kind === "cancelled") return
    deps.settle()
    const document = deps.core.document
    const written = yield* exportSvg({
      name: document.name,
      canvas: document.canvas,
      shapes: snapshotProject(document, null).shapes,
      area: areaOf(deps.core, request.area),
      background: request.transparent ? "transparent" : "canvas"
    }, deps.persistence.getBlob, browserMeasure())
    const kind = yield* save(target, written.blob, name)
    report(deps, savedText(kind, name), written.missing)
  }).pipe(Effect.catch((error) => Effect.sync(() => deps.notice(transferText(error)))))

export const importSvg = (deps: FileDeps, file: File, at: Point | null): Effect.Effect<void> =>
  Effect.gen(function*() {
    const bytes = new Uint8Array(yield* Effect.promise(() => file.arrayBuffer()))
    const parsed = yield* parseSvg(bytes, (hash) => deps.persistence.getBlob(hash).pipe(Effect.map((record) => record !== null)))
    for (const image of parsed.images) {
      const id = yield* deps.persistence.putBlob(image.bytes.buffer, image.type)
      deps.remember(id, image.bytes.buffer, image.type)
    }
    const elements = withIds(parsed.shapes)
    const box = contentArea(elements) ?? { x: 0, y: 0, width: 0, height: 0 }
    const pasted = pasteElements(deps.core, elements, box, at, deps.viewSize(), "Import SVG")
    if (pasted && parsed.repaired > 0) deps.notice(repairNotice(parsed.repaired))
  }).pipe(Effect.catch((error) => Effect.sync(() => deps.notice(transferText(error)))))
