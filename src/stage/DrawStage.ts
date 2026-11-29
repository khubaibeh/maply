import { Mount } from "@effect/ui"
import { Effect, Option, Queue, Schema, Stream } from "effect"
import type { Point, Rect } from "../domain/model.ts"
import { repairNotice } from "../domain/pathEdit.ts"
import { addElements, setFields } from "../engine/edits.ts"
import type { EngineCore } from "../engine/engine.ts"
import { EngineInstance } from "../engine/service.ts"
import { Persistence } from "../persistence/service.ts"
import {
  type ClipPayload,
  clipFromHtml,
  capPastedText,
  clipPlain,
  clipType,
  copySelection,
  cutSelection,
  decodeClip,
  importAssets,
  ownClip,
  pasteClip,
  pasteElements,
  rememberAsset,
  textCutNotice,
  writeClipData
} from "./clipboard.ts"
import { CameraSaver, readCamera } from "./cameraStore.ts"
import { pointerFeed } from "./pointer.ts"
import { cutPathHint } from "./pointInput.ts"
import { Stage, type StageTheme } from "./stage.ts"
import { uniqueNames } from "./tools.ts"

export const StageTool = Schema.Literals(["select", "hand", "rect", "circle", "path", "text", "image"])
export type StageTool = typeof StageTool.Type

export const ViewRequest = Schema.Struct({
  kind: Schema.Literals(["open", "fit", "in", "out", "actual", "selection"]),
  id: Schema.Number
})
export type ViewRequest = typeof ViewRequest.Type

export const ReplaceRequest = Schema.Struct({
  kind: Schema.Literals(["replace", "crop"]),
  element: Schema.String,
  id: Schema.Number
})
export type ReplaceRequest = typeof ReplaceRequest.Type

export const PasteRequest = Schema.Struct({
  x: Schema.Number,
  y: Schema.Number,
  id: Schema.Number
})
export type PasteRequest = typeof PasteRequest.Type

export const ContinueRequest = Schema.Struct({ id: Schema.Number })
export type ContinueRequest = typeof ContinueRequest.Type
export const DropRequest = Schema.Struct({ id: Schema.Number })
export type DropRequest = typeof DropRequest.Type

export const nothingToPaste = "Nothing to paste"
export const copiedPath = "Copied path"
const noOpenEnd = "Select one open end to continue the path"

export type StageReport =
  | { readonly kind: "mode"; readonly mode: string }
  | { readonly kind: "tool-done" }
  | { readonly kind: "notice"; readonly text: string }
  | { readonly kind: "menu"; readonly x: number; readonly y: number; readonly width: number; readonly height: number }

const readTheme = (): StageTheme => {
  const style = getComputedStyle(document.documentElement)
  const token = (name: string, fallback: string) => style.getPropertyValue(name).trim() || fallback
  return { background: token("--canvas", "#ececec"), marks: token("--fr", "#8a8a8a"), edge: token("--rule", "#d9d9d9") }
}

const pickImage = (): Promise<File | null> =>
  new Promise((resolve) => {
    const input = document.createElement("input")
    input.type = "file"
    input.accept = "image/png,image/jpeg,image/webp,image/gif,image/svg+xml"
    input.addEventListener("change", () => resolve(input.files?.[0] ?? null), { once: true })
    input.addEventListener("cancel", () => resolve(null), { once: true })
    input.click()
  })

const measureImage = async (file: Blob): Promise<{ width: number; height: number }> => {
  const bitmap = await createImageBitmap(file)
  const size = { width: bitmap.width, height: bitmap.height }
  bitmap.close()
  return size
}

const imageGap = 16

const naturalSize = (core: EngineCore, natural: { width: number; height: number }): { width: number; height: number } => {
  const frame = core.document.canvas
  const scale = Math.min(1, frame.width / natural.width, frame.height / natural.height)
  return { width: Math.max(1, Math.round(natural.width * scale)), height: Math.max(1, Math.round(natural.height * scale)) }
}

export const placeImages = (
  sizes: ReadonlyArray<{ width: number; height: number }>,
  rect: Rect | null,
  at: Point
): Array<Rect> => {
  if (sizes.length === 1 && rect !== null && rect.width > 1 && rect.height > 1) return [rect]
  const total = sizes.reduce((sum, size) => sum + size.width, 0) + imageGap * (sizes.length - 1)
  let x = Math.round(at.x - total / 2)
  return sizes.map((size) => {
    const box = { x, y: Math.round(at.y - size.height / 2), width: size.width, height: size.height }
    x += size.width + imageGap
    return box
  })
}

const hasFiles = (event: DragEvent): boolean => event.dataTransfer?.types.includes("Files") === true

export const DrawStage = Mount.makeStream(
  "DrawStage",
  {
    args: {
      tool: StageTool,
      view: Schema.NullOr(ViewRequest),
      replace: Schema.NullOr(ReplaceRequest),
      paste: Schema.NullOr(PasteRequest),
      pen: Schema.NullOr(ContinueRequest),
      drop: Schema.NullOr(DropRequest)
    }
  },
  (node: HTMLElement, _args, changes) =>
    Stream.callback<StageReport, never, EngineInstance | Persistence>(Effect.fnUntraced(function*(queue) {
      const core = yield* EngineInstance
      const persistence = yield* Persistence
      const load = (id: string) =>
        Effect.runPromise(
          persistence.getBlob(id).pipe(
            Effect.map((record) => {
              if (record === null) return null
              rememberAsset(id, record.bytes, record.type)
              return { bytes: record.bytes.slice(0), type: record.type }
            }),
            Effect.option,
            Effect.map(Option.getOrNull)
          )
        )
      const store = async (file: File): Promise<{ id: string; width: number; height: number }> => {
        const natural = await measureImage(file)
        const bytes = await file.arrayBuffer()
        const type = file.type || "application/octet-stream"
        const id = await Effect.runPromise(persistence.putBlob(bytes, type))
        rememberAsset(id, bytes, type)
        return { id, ...natural }
      }
      const notice = (text: string) => Queue.offerUnsafe(queue, { kind: "notice", text })
      const failed = (error: unknown) =>
        notice(error instanceof Error && error.message !== "" ? error.message : "This image could not be read.")
      const insert = (files: ReadonlyArray<File>, rect: Rect | null, at: Point) =>
        Promise.all(files.map(store)).then((assets) => {
          const boxes = placeImages(assets.map((asset) => naturalSize(core, asset)), rect, at)
          const names = uniqueNames(core, "image", assets.length)
          core.run(addElements(assets.map((asset, i) => ({
            type: "image" as const,
            name: names[i]!,
            locked: false,
            visible: true,
            ...boxes[i]!,
            assetId: asset.id,
            crop: { x: 0, y: 0, width: 1, height: 1 },
            bindable: false
          })), assets.length > 1 ? "Add images" : "Add image"))
        }, failed)
      let pointer: Point | null = null
      let restored: string | null = null
      const saver = new CameraSaver()
      const stage = yield* Effect.acquireRelease(
        Effect.sync(() =>
          new Stage(node, core, {
            assets: { load },
            theme: readTheme(),
            onPointer: (at) => {
              pointer = at
              pointerFeed.set(at)
            },
            onCamera: (view) => {
              const project = persistence.status().project
              if (project !== null && project === restored) saver.note(project, view)
            },
            onEvent: (event) => {
              if (event.kind === "tool-done" || event.kind === "notice") Queue.offerUnsafe(queue, event)
              else if (event.kind === "context-menu") Queue.offerUnsafe(queue, { kind: "menu", x: event.x, y: event.y, width: event.width, height: event.height })
              else {
                void pickImage().then((file) => {
                  if (file !== null) void insert([file], event.rect, event.at)
                })
              }
            }
          })
        ),
        (stage) => Effect.sync(() => {
          saver.flush()
          stage.close()
          pointerFeed.set(null)
        })
      )
      const restore = () => {
        const project = persistence.status().project
        const saved = project === null ? null : readCamera(project)
        restored = project
        if (saved === null) stage.fit()
        else stage.restoreView(saved)
      }
      const leave = () => saver.flush()
      yield* Effect.acquireRelease(
        Effect.sync(() => window.addEventListener("pagehide", leave)),
        () => Effect.sync(() => window.removeEventListener("pagehide", leave))
      )
      const retheme = () => stage.setTheme(readTheme())
      const media = window.matchMedia("(prefers-color-scheme: dark)")
      const observer = new MutationObserver(retheme)
      yield* Effect.acquireRelease(
        Effect.sync(() => {
          media.addEventListener("change", retheme)
          observer.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] })
        }),
        () =>
          Effect.sync(() => {
            media.removeEventListener("change", retheme)
            observer.disconnect()
          })
      )
      let depth = 0
      const onDragEnter = (event: DragEvent) => {
        if (!hasFiles(event)) return
        depth++
        node.classList.add("dropping")
      }
      const onDragOver = (event: DragEvent) => {
        if (!hasFiles(event)) return
        event.preventDefault()
        if (event.dataTransfer !== null) event.dataTransfer.dropEffect = core.access.mode === "ready" ? "copy" : "none"
      }
      const onDragLeave = (event: DragEvent) => {
        if (!hasFiles(event)) return
        depth = Math.max(0, depth - 1)
        if (depth === 0) node.classList.remove("dropping")
      }
      const onDrop = (event: DragEvent) => {
        depth = 0
        node.classList.remove("dropping")
        if (!hasFiles(event)) return
        event.preventDefault()
        const all = Array.from(event.dataTransfer?.files ?? [])
        const images = all.filter((file) => file.type.startsWith("image/"))
        if (images.length < all.length) notice("Only images can be dropped")
        if (images.length === 0 || core.access.mode !== "ready") return
        const rect = node.getBoundingClientRect()
        const view = core.camera
        void insert(images, null, {
          x: view.x + (event.clientX - rect.left) / view.zoom,
          y: view.y + (event.clientY - rect.top) / view.zoom
        })
      }
      const guard = (event: DragEvent) => {
        if (hasFiles(event)) event.preventDefault()
      }
      yield* Effect.acquireRelease(
        Effect.sync(() => {
          node.addEventListener("dragenter", onDragEnter)
          node.addEventListener("dragover", onDragOver)
          node.addEventListener("dragleave", onDragLeave)
          node.addEventListener("drop", onDrop)
          window.addEventListener("dragover", guard)
          window.addEventListener("drop", guard)
        }),
        () =>
          Effect.sync(() => {
            node.removeEventListener("dragenter", onDragEnter)
            node.removeEventListener("dragover", onDragOver)
            node.removeEventListener("dragleave", onDragLeave)
            node.removeEventListener("drop", onDrop)
            window.removeEventListener("dragover", guard)
            window.removeEventListener("drop", guard)
          })
      )
      const typing = (event: Event) => {
        const target = event.target
        if (!(target instanceof HTMLElement)) return false
        return target.isContentEditable || target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement ||
          (window.getSelection()?.toString() ?? "") !== ""
      }
      const onCopy = (event: ClipboardEvent) => {
        if (typing(event) || document.querySelector("dialog[open]") !== null) return
        if (event.type === "cut" && core.session.points.active) {
          event.preventDefault()
          notice(cutPathHint)
          return
        }
        const out = event.type === "cut" ? cutSelection(core) : copySelection(core)
        if (out === null || event.clipboardData === null) return
        event.preventDefault()
        writeClipData(event.clipboardData, out)
        if (event.type === "copy" && core.session.points.active) stage.showPointHint(copiedPath)
      }
      const put = (bytes: ArrayBuffer, type: string) => Effect.runPromise(persistence.putBlob(bytes, type))
      const centre = (): Point => {
        const view = core.camera
        const box = node.getBoundingClientRect()
        return { x: view.x + box.width / 2 / view.zoom, y: view.y + box.height / 2 / view.zoom }
      }
      const worldOf = (at: { readonly x: number; readonly y: number }): Point => {
        const view = core.camera
        return { x: view.x + at.x / view.zoom, y: view.y + at.y / view.zoom }
      }
      const pastePayload = (payload: ClipPayload, at: { readonly x: number; readonly y: number } | null): void => {
        if (ownClip(payload)) {
          pasteClip(core, at)
          return
        }
        void importAssets(payload, put).then((elements) => {
          if (pasteElements(core, elements, payload.box, at) && payload.repaired > 0) notice(repairNotice(payload.repaired))
        }, () => notice("This paste could not be read."))
      }
      const pasteText = (text: string, at: Point | null): boolean => {
        const capped = capPastedText(text)
        const pasted = stage.pasteText(capped.text, at)
        if (pasted && capped.cut) notice(textCutNotice)
        return pasted
      }
      const readPayload = (data: DataTransfer): ClipPayload | null => {
        const json = data.getData(clipType)
        if (json !== "") return decodeClip(json)
        const html = data.getData("text/html")
        return html === "" ? null : clipFromHtml(html)
      }
      const onPaste = (event: ClipboardEvent) => {
        if (typing(event) || document.querySelector("dialog[open]") !== null) return
        const data = event.clipboardData
        if (data === null || core.access.mode !== "ready") return
        const payload = readPayload(data)
        if (payload !== null) {
          event.preventDefault()
          pastePayload(payload, null)
          return
        }
        const file = Array.from(data.files).find((item) => item.type.startsWith("image/"))
        if (file !== undefined) {
          event.preventDefault()
          void insert([file], null, pointer ?? centre())
          return
        }
        const text = data.getData("text/plain")
        if (text.trim() !== "" && text !== clipPlain()) {
          event.preventDefault()
          pasteText(text, pointer)
          return
        }
        if (pasteClip(core)) event.preventDefault()
      }
      const readSystem = async (): Promise<ClipboardItems | null> => {
        if (navigator.clipboard === undefined || typeof navigator.clipboard.read !== "function") return null
        try {
          return await navigator.clipboard.read()
        } catch {
          return null
        }
      }
      const readType = async (items: ClipboardItems, type: string): Promise<Blob | null> => {
        for (const item of items) {
          if (!item.types.includes(type)) continue
          try {
            return await item.getType(type)
          } catch {
            continue
          }
        }
        return null
      }
      const menuPaste = async (at: { readonly x: number; readonly y: number }): Promise<void> => {
        if (core.access.mode !== "ready") return
        const items = await readSystem()
        if (items !== null) {
          const html = await readType(items, "text/html")
          const payload = html === null ? null : clipFromHtml(await html.text())
          if (payload !== null) {
            pastePayload(payload, at)
            return
          }
          const imageType = items.flatMap((item) => item.types).find((type) => type.startsWith("image/"))
          const image = imageType === undefined ? null : await readType(items, imageType)
          if (image !== null) {
            await insert([new File([image], "pasted", { type: image.type })], null, worldOf(at))
            return
          }
          const plain = await readType(items, "text/plain")
          const text = plain === null ? "" : await plain.text()
          if (text.trim() !== "" && text !== clipPlain() && pasteText(text, worldOf(at))) return
        }
        if (!pasteClip(core, at)) notice(nothingToPaste)
      }
      yield* Effect.acquireRelease(
        Effect.sync(() => {
          document.addEventListener("copy", onCopy)
          document.addEventListener("cut", onCopy)
          document.addEventListener("paste", onPaste)
        }),
        () =>
          Effect.sync(() => {
            document.removeEventListener("copy", onCopy)
            document.removeEventListener("cut", onCopy)
            document.removeEventListener("paste", onPaste)
          })
      )
      Queue.offerUnsafe(queue, { kind: "mode", mode: stage.stats.mode })
      let viewId = -1
      let replaceId = -1
      let pasteId = -1
      let penId = -1
      let dropId = -1
      yield* Stream.runForEach(changes, ({ tool, view, replace, paste, pen, drop }) =>
        Effect.sync(() => {
          if (drop !== null && drop.id !== dropId) {
            dropId = drop.id
            stage.dropDraft()
          }
          const asked = pen !== null && pen.id !== penId
          if (pen !== null) penId = pen.id
          const end = asked ? stage.continueEnd() : null
          stage.setTool(tool)
          if (asked && (end === null || !stage.continuePath(end))) notice(noOpenEnd)
          if (view !== null && view.id !== viewId) {
            viewId = view.id
            if (view.kind === "open") {
              saver.flush()
              restored = null
              requestAnimationFrame(restore)
            } else if (view.kind === "fit") requestAnimationFrame(() => stage.fit())
            else if (view.kind === "in") stage.zoomStep(1)
            else if (view.kind === "out") stage.zoomStep(-1)
            else if (view.kind === "selection") stage.fitSelection()
            else stage.zoomTo(1)
          }
          if (paste !== null && paste.id !== pasteId) {
            pasteId = paste.id
            void menuPaste(paste)
          }
          if (replace !== null && replace.id !== replaceId) {
            replaceId = replace.id
            const element = replace.element
            if (replace.kind === "crop") {
              stage.editShape(element)
              return
            }
            void pickImage().then((file) => {
              if (file === null) return
              store(file).then((asset) => {
                core.run(setFields([element], { assetId: asset.id }, { label: "Replace image" }))
              }, failed)
            })
          }
        })).pipe(Effect.forkScoped)
    }))
)
