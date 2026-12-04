import { Mount } from "@effect/ui"
import { Cause, Clock, Data, Effect, FiberSet, Option, Queue, Schema, Stream } from "effect"
import { bindableByDefault, type Point, type Rect } from "../domain/model.ts"
import { repairNotice } from "../ui/text.ts"
import { addElements, setFields } from "../engine/edits.ts"
import { EngineInstance } from "../engine/service.ts"
import type { StorageError } from "../persistence/reads.ts"
import { Persistence } from "../persistence/service.ts"
import {
  type ClipPayload,
  type ViewSize,
  capPastedText,
  ClipboardStore,
  pasteElements,
  readClipData,
  readClipHtml,
  textCutNotice,
  writeClipData
} from "./input/clipboard.ts"
import { CameraSaver, readCamera } from "./camera/cameraStore.ts"
import { downloadProject, downloadSvg, type FileDeps, FileRequest, importSvg } from "./fileActions.ts"
import { isProjectName, isSvgFile } from "../transfer/openFile.ts"
import { PointerFeed } from "./input/pointer.ts"
import { cutPathHint } from "./points/pointInput.ts"
import type { AssetSource } from "./assets.ts"
import { defaultTheme, Stage, type StageTheme } from "./stage.ts"
import { placeImages, roomOf, viewMargin } from "./tools/imagePlace.ts"
import { uniqueNames } from "./tools/tools.ts"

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
  | { readonly kind: "tool-done" }
  | { readonly kind: "notice"; readonly text: string; readonly tone?: "info" | "bad" }
  | { readonly kind: "menu"; readonly x: number; readonly y: number; readonly width: number; readonly height: number }
  | { readonly kind: "open-file"; readonly file: File }

const readTheme = (): StageTheme => {
  const style = getComputedStyle(document.documentElement)
  const token = (name: string, fallback: string) => style.getPropertyValue(name).trim() || fallback
  return {
    background: token("--stage", defaultTheme.background),
    dot: token("--stage-dot", defaultTheme.dot),
    marks: token("--muted", defaultTheme.marks),
    edge: token("--paper-edge", defaultTheme.edge),
    shadow: token("--paper-shadow", defaultTheme.shadow)
  }
}

class ImageUnreadable extends Data.TaggedError("ImageUnreadable")<{ readonly message: string }> {}

const unreadable = (cause: unknown) => new ImageUnreadable({ message: cause instanceof Error ? cause.message : "" })

const pickFile = (accept: string): Effect.Effect<File | null> => Effect.callback<File | null>((resume) => {
  const input = document.createElement("input")
  input.type = "file"
  input.accept = accept
  input.addEventListener("change", () => resume(Effect.succeed(input.files?.[0] ?? null)), { once: true })
  input.addEventListener("cancel", () => resume(Effect.succeed(null)), { once: true })
  input.click()
})

const pickImage = pickFile("image/png,image/jpeg,image/webp,image/gif")

const measureImage = (file: Blob) =>
  Effect.tryPromise({ try: () => createImageBitmap(file), catch: unreadable }).pipe(
    Effect.map((bitmap) => {
      const size = { width: bitmap.width, height: bitmap.height }
      bitmap.close()
      return size
    })
  )

const nextFrame: Effect.Effect<void> = Effect.callback<void>((resume) => {
  const frame = requestAnimationFrame(() => resume(Effect.void))
  return Effect.sync(() => cancelAnimationFrame(frame))
})

const readSystem: Effect.Effect<ClipboardItems | null> = Effect.suspend(() =>
  navigator.clipboard === undefined || typeof navigator.clipboard.read !== "function"
    ? Effect.succeed(null)
    : Effect.tryPromise(() => navigator.clipboard.read()).pipe(Effect.orElseSucceed(() => null))
)

const readType = Effect.fnUntraced(function*(items: ClipboardItems, type: string) {
  for (const item of items) {
    if (!item.types.includes(type)) continue
    const blob = yield* Effect.option(Effect.tryPromise(() => item.getType(type)))
    if (Option.isSome(blob)) return blob.value
  }
  return null
})

const readText = (blob: Blob): Effect.Effect<string> => Effect.tryPromise(() => blob.text()).pipe(Effect.orElseSucceed(() => ""))

const hasFiles = (event: DragEvent): boolean => event.dataTransfer?.types.includes("Files") === true

export const DrawStage = Mount.makeStream(
  "DrawStage",
  {
    args: {
      tool: StageTool,
      hint: Schema.Boolean,
      view: Schema.NullOr(ViewRequest),
      replace: Schema.NullOr(ReplaceRequest),
      paste: Schema.NullOr(PasteRequest),
      pen: Schema.NullOr(ContinueRequest),
      drop: Schema.NullOr(DropRequest),
      pick: Schema.NullOr(DropRequest),
      file: Schema.NullOr(FileRequest)
    }
  },
  (node: HTMLElement, _args, changes) =>
    Stream.callback<StageReport, never, EngineInstance | Persistence | PointerFeed | ClipboardStore>(Effect.fnUntraced(function*(queue) {
      const core = yield* EngineInstance
      const clock = yield* Clock.Clock
      const clipboard = yield* ClipboardStore
      const pointerFeed = yield* PointerFeed
      const persistence = yield* Persistence
      const fork = yield* FiberSet.makeRuntime()
      const run = (effect: Effect.Effect<void>) => {
        fork(Effect.catchCause(effect, (cause) => Cause.hasInterruptsOnly(cause) ? Effect.void : Effect.logError("stage task failed", cause)))
      }
      const assets: AssetSource = {
        load: (id) =>
          persistence.getBlob(id).pipe(
            Effect.map((record) => {
              if (record === null) return null
              clipboard.remember(id, record.bytes, record.type)
              return { bytes: record.bytes.slice(0), type: record.type }
            }),
            Effect.option,
            Effect.map(Option.getOrNull)
          ),
        fork: run
      }
      const store = Effect.fnUntraced(function*(file: File) {
        const natural = yield* measureImage(file)
        const bytes = yield* Effect.tryPromise({ try: () => file.arrayBuffer(), catch: unreadable })
        const type = file.type || "application/octet-stream"
        const id = yield* persistence.putBlob(bytes, type)
        clipboard.remember(id, bytes, type)
        return { id, ...natural }
      })
      const notice = (text: string, tone: "info" | "bad" = "info") => Queue.offerUnsafe(queue, { kind: "notice", text, tone })
      const failed = (error: ImageUnreadable | StorageError) =>
        notice(error.message !== "" ? error.message : "This image could not be read.", "bad")
      const room = (): Rect => {
        const view = core.camera
        const box = node.getBoundingClientRect()
        const seen = { x: view.x, y: view.y, width: box.width / view.zoom, height: box.height / view.zoom }
        return roomOf(core.document.canvas, seen, viewMargin / view.zoom)
      }
      const insert = (files: ReadonlyArray<File>, rect: Rect | null, at: Point | null): Effect.Effect<void> =>
        Effect.forEach(files, store, { concurrency: "unbounded" }).pipe(Effect.match({
          onFailure: failed,
          onSuccess: (stored) => {
            const boxes = placeImages(stored, rect, at, core.document.canvas, room())
            const names = uniqueNames(core, "image", stored.length)
            core.run(addElements(stored.map((asset, i) => ({
              type: "image" as const,
              name: names[i]!,
              locked: false,
              visible: true,
              ...boxes[i]!,
              assetId: asset.id,
              crop: { x: 0, y: 0, width: 1, height: 1 },
              bindable: bindableByDefault.image
            })), stored.length > 1 ? "Add images" : "Add image"))
          }
        }))
      let pointer: Point | null = null
      let restored: string | null = null
      const saver = new CameraSaver(assets.fork)
      const stage = yield* Effect.acquireRelease(
        Effect.sync(() =>
          new Stage(node, core, {
            now: () => Number(clock.monotonicTimeNanosUnsafe()) / 1e6,
            assets,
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
              else run(pickImage.pipe(Effect.flatMap((file) => file === null ? Effect.void : insert([file], event.rect, event.at))))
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
        if (event.dataTransfer !== null) event.dataTransfer.dropEffect = "copy"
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
        const project = all.find((file) => isProjectName(file.name))
        if (project !== undefined) {
          Queue.offerUnsafe(queue, { kind: "open-file", file: project })
          return
        }
        const svgs = all.filter(isSvgFile)
        const images = all.filter((file) => file.type.startsWith("image/") && !isSvgFile(file))
        if (svgs.length + images.length < all.length) notice("Drop images, mappd SVGs or .mappd files")
        if (core.mode() !== "ready") return
        const rect = node.getBoundingClientRect()
        const view = core.camera
        const local = { x: event.clientX - rect.left, y: event.clientY - rect.top }
        for (const svg of svgs) run(importSvg(fileDeps, svg, local))
        if (images.length === 0) return
        run(insert(images, null, { x: view.x + local.x / view.zoom, y: view.y + local.y / view.zoom }))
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
        if (node.inert) return true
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
        const out = event.type === "cut" ? clipboard.cut(core) : clipboard.copy(core)
        if (out === null || event.clipboardData === null) return
        event.preventDefault()
        writeClipData(event.clipboardData, out)
        if (event.type === "copy" && core.session.points.active) stage.input.showPointHint(copiedPath)
      }
      const viewSize = (): ViewSize => {
        const box = node.getBoundingClientRect()
        return { width: Math.max(1, box.width), height: Math.max(1, box.height) }
      }
      const fileDeps: FileDeps = {
        core,
        persistence,
        notice,
        viewSize,
        settle: () => {
          stage.input.finishCrop()
          core.settle()
        },
        remember: (id, bytes, type) => clipboard.remember(id, bytes, type)
      }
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
        if (clipboard.owns(payload)) {
          clipboard.paste(core, at, viewSize())
          return
        }
        run(clipboard.importAssets(payload, persistence.putBlob).pipe(
          Effect.map((elements) => {
            if (pasteElements(core, elements, payload.box, at, viewSize()) && payload.repaired > 0) notice(repairNotice(payload.repaired))
          }),
          Effect.catchCause((cause) =>
            Cause.hasInterruptsOnly(cause)
              ? Effect.void
              : Effect.andThen(Effect.logError("paste failed", cause), Effect.sync(() => notice("This paste could not be read.", "bad")))
          )
        ))
      }
      const pasteText = (text: string, at: Point | null): boolean => {
        const capped = capPastedText(text)
        const pasted = stage.input.pasteText(capped.text, at)
        if (pasted && capped.cut) notice(textCutNotice)
        return pasted
      }
      const onPaste = (event: ClipboardEvent) => {
        if (typing(event) || document.querySelector("dialog[open]") !== null) return
        const data = event.clipboardData
        if (data === null || core.mode() !== "ready") return
        const read = readClipData(data)
        if (read.kind !== "none") {
          event.preventDefault()
          if (read.kind === "bad") notice(read.notice, "bad")
          else pastePayload(read.payload, null)
          return
        }
        const file = Array.from(data.files).find((item) => item.type.startsWith("image/"))
        if (file !== undefined) {
          event.preventDefault()
          run(insert([file], null, pointer ?? centre()))
          return
        }
        const text = data.getData("text/plain")
        if (text.trim() !== "" && text !== clipboard.plain()) {
          event.preventDefault()
          pasteText(text, pointer)
          return
        }
        if (clipboard.paste(core, null, viewSize())) event.preventDefault()
      }
      const menuPaste = Effect.fnUntraced(function*(at: { readonly x: number; readonly y: number }) {
        if (core.mode() !== "ready") return
        const items = yield* readSystem
        if (items !== null) {
          const html = yield* readType(items, "text/html")
          const read = html === null ? null : readClipHtml(yield* readText(html))
          if (read !== null && read.kind !== "none") {
            if (read.kind === "bad") notice(read.notice, "bad")
            else pastePayload(read.payload, at)
            return
          }
          const imageType = items.flatMap((item) => item.types).find((type) => type.startsWith("image/"))
          const image = imageType === undefined ? null : yield* readType(items, imageType)
          if (image !== null) {
            yield* insert([new File([image], "pasted", { type: image.type })], null, worldOf(at))
            return
          }
          const plain = yield* readType(items, "text/plain")
          const text = plain === null ? "" : yield* readText(plain)
          if (text.trim() !== "" && text !== clipboard.plain() && pasteText(text, worldOf(at))) return
        }
        if (!clipboard.paste(core, at, viewSize())) notice(nothingToPaste)
      })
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
      let viewId = -1
      let replaceId = -1
      let pasteId = -1
      let penId = -1
      let dropId = -1
      let pickId = -1
      let fileId = -1
      yield* Stream.runForEach(changes, ({ tool, hint, view, replace, paste, pen, drop, pick, file }) =>
        Effect.sync(() => {
          if (file !== null && file.id !== fileId) {
            fileId = file.id
            if (file.kind === "download") run(downloadProject(fileDeps))
            else if (file.kind === "export-svg") run(downloadSvg(fileDeps, file))
            else {
              run(pickFile(".svg,image/svg+xml").pipe(Effect.flatMap((picked) =>
                picked !== null && core.mode() === "ready" ? importSvg(fileDeps, picked, null) : Effect.void
              )))
            }
          }
          if (pick !== null && pick.id !== pickId) {
            pickId = pick.id
            run(pickImage.pipe(Effect.flatMap((file) => {
              Queue.offerUnsafe(queue, { kind: "tool-done" })
              return file !== null && core.mode() === "ready" ? insert([file], null, null) : Effect.void
            })))
          }
          if (drop !== null && drop.id !== dropId) {
            dropId = drop.id
            stage.input.dropDraft()
          }
          const asked = pen !== null && pen.id !== penId
          if (pen !== null) penId = pen.id
          const end = asked ? stage.input.continueEnd() : null
          stage.input.setTool(tool)
          stage.showHint(hint)
          if (asked && (end === null || !stage.input.continuePath(end))) notice(noOpenEnd)
          if (view !== null && view.id !== viewId) {
            viewId = view.id
            if (view.kind === "open") {
              saver.flush()
              restored = null
              run(Effect.andThen(nextFrame, Effect.sync(restore)))
            } else if (view.kind === "fit") run(Effect.andThen(nextFrame, Effect.sync(() => stage.fit())))
            else if (view.kind === "in") stage.zoomStep(1)
            else if (view.kind === "out") stage.zoomStep(-1)
            else if (view.kind === "selection") stage.fitSelection()
            else stage.zoomTo(1)
          }
          if (paste !== null && paste.id !== pasteId) {
            pasteId = paste.id
            run(menuPaste(paste))
          }
          if (replace !== null && replace.id !== replaceId) {
            replaceId = replace.id
            const element = replace.element
            if (replace.kind === "crop") {
              stage.input.editShape(element)
              return
            }
            run(pickImage.pipe(Effect.flatMap((file) =>
              file === null ? Effect.void : store(file).pipe(Effect.match({
                onFailure: failed,
                onSuccess: (asset) => {
                  core.run(setFields([element], { assetId: asset.id }, { label: "Replace image" }))
                }
              }))
            )))
          }
        })).pipe(Effect.forkScoped)
    }))
)
