import { Mount } from "@effect/ui"
import { Effect, Option, Queue, Schema, Stream } from "effect"
import type { Point, Rect } from "../domain/model.ts"
import { addElements, setFields } from "../engine/edits.ts"
import type { EngineCore } from "../engine/engine.ts"
import { EngineInstance } from "../engine/service.ts"
import { Persistence } from "../persistence/service.ts"
import { clipText, copySelection, cutSelection, pasteClip } from "./clipboard.ts"
import { pointerFeed } from "./pointer.ts"
import { Stage, type StageTheme } from "./stage.ts"
import { uniqueNames } from "./tools.ts"

export const StageTool = Schema.Literals(["select", "hand", "rect", "circle", "path", "text", "image"])
export type StageTool = typeof StageTool.Type

export const ViewRequest = Schema.Struct({
  kind: Schema.Literals(["fit", "in", "out", "actual", "selection"]),
  id: Schema.Number
})
export type ViewRequest = typeof ViewRequest.Type

export const ReplaceRequest = Schema.Struct({
  kind: Schema.Literals(["replace", "crop"]),
  element: Schema.String,
  id: Schema.Number
})
export type ReplaceRequest = typeof ReplaceRequest.Type

export type StageReport =
  | { readonly kind: "mode"; readonly mode: string }
  | { readonly kind: "tool-done" }
  | { readonly kind: "image-failed"; readonly reason: string }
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
  { args: { tool: StageTool, view: Schema.NullOr(ViewRequest), replace: Schema.NullOr(ReplaceRequest) } },
  (node: HTMLElement, _args, changes) =>
    Stream.callback<StageReport, never, EngineInstance | Persistence>(Effect.fnUntraced(function*(queue) {
      const core = yield* EngineInstance
      const persistence = yield* Persistence
      const load = (id: string) =>
        Effect.runPromise(
          persistence.getBlob(id).pipe(
            Effect.map((record) => record === null ? null : { bytes: record.bytes.slice(0), type: record.type }),
            Effect.option,
            Effect.map(Option.getOrNull)
          )
        )
      const store = async (file: File): Promise<{ id: string; width: number; height: number }> => {
        const natural = await measureImage(file)
        const bytes = await file.arrayBuffer()
        const id = await Effect.runPromise(persistence.putBlob(bytes, file.type || "application/octet-stream"))
        return { id, ...natural }
      }
      const failed = (error: unknown) =>
        Queue.offerUnsafe(queue, {
          kind: "image-failed",
          reason: error instanceof Error && error.message !== "" ? error.message : "This image could not be read."
        })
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
      const stage = yield* Effect.acquireRelease(
        Effect.sync(() =>
          new Stage(node, core, {
            assets: { load },
            theme: readTheme(),
            onPointer: (at) => pointerFeed.set(at),
            onEvent: (event) => {
              if (event.kind === "tool-done") Queue.offerUnsafe(queue, event)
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
          stage.close()
          pointerFeed.set(null)
        })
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
        if (images.length < all.length) Queue.offerUnsafe(queue, { kind: "image-failed", reason: "Only images can be dropped" })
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
        const text = event.type === "cut" ? cutSelection(core) : copySelection(core)
        if (text === null) return
        event.preventDefault()
        event.clipboardData?.setData("text/plain", text)
      }
      const onPaste = (event: ClipboardEvent) => {
        if (typing(event) || document.querySelector("dialog[open]") !== null) return
        const data = event.clipboardData
        const file = data === null ? undefined : Array.from(data.files).find((item) => item.type.startsWith("image/"))
        if (file !== undefined && core.access.mode === "ready") {
          event.preventDefault()
          const view = core.camera
          const box = node.getBoundingClientRect()
          void insert([file], null, { x: view.x + box.width / 2 / view.zoom, y: view.y + box.height / 2 / view.zoom })
          return
        }
        const text = data?.getData("text/plain") ?? ""
        if (text === "" || text === clipText()) {
          if (pasteClip(core)) event.preventDefault()
        }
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
      yield* Stream.runForEach(changes, ({ tool, view, replace }) =>
        Effect.sync(() => {
          stage.setTool(tool)
          if (view !== null && view.id !== viewId) {
            viewId = view.id
            if (view.kind === "fit") requestAnimationFrame(() => stage.fit())
            else if (view.kind === "in") stage.zoomStep(1)
            else if (view.kind === "out") stage.zoomStep(-1)
            else if (view.kind === "selection") stage.fitSelection()
            else stage.zoomTo(1)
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
