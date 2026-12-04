import { Component, Mount } from "@effect/ui"
import { Effect, Queue, Schema, Stream } from "effect"
import { focusQuietly } from "../ui/focus.ts"

export const FocusInput = Mount.make(
  "FocusInput",
  {},
  (node: HTMLInputElement) =>
    Effect.sync(() => {
      node.focus({ preventScroll: true })
      node.select()
    }).pipe(Effect.as(Component.noop))
)

export const FocusElement = Mount.make(
  "FocusElement",
  {},
  (node: HTMLElement) =>
    Effect.sync(() => node.focus({ preventScroll: true })).pipe(Effect.as(Component.noop))
)

export const FocusEnd = Mount.make(
  "FocusEnd",
  {},
  (node: HTMLInputElement) =>
    Effect.sync(() => {
      node.focus({ preventScroll: true })
      node.setSelectionRange(node.value.length, node.value.length)
    }).pipe(Effect.as(Component.noop))
)

export const FocusGrid = Mount.make(
  "FocusGrid",
  {},
  (node: HTMLElement) =>
    Effect.sync(() => node.closest(".names")?.querySelector<HTMLElement>(".names-grid")?.focus({ preventScroll: true })).pipe(
      Effect.as(Component.noop)
    )
)

export const menuItems = (node: HTMLElement): Array<HTMLButtonElement> =>
  Array.from(node.querySelectorAll<HTMLButtonElement>(".menu-item")).filter((item) => !item.disabled)

export const menuStep = (key: string, index: number, count: number): number | null => {
  if (key === "ArrowDown") return index < 0 ? 0 : (index + 1) % count
  if (key === "ArrowUp") return index < 0 ? count - 1 : (index - 1 + count) % count
  if (key === "Home") return 0
  if (key === "End") return count - 1
  return null
}

export const TrackStageMenu = Mount.makeStream(
  "TrackStageMenu",
  {},
  (node: HTMLElement) =>
    Stream.callback<"outside">((queue) =>
      Effect.acquireRelease(
        Effect.sync(() => {
          menuItems(node)[0]?.focus({ preventScroll: true })
          const onKey = (event: KeyboardEvent) => {
            const items = menuItems(node)
            if (items.length === 0) return
            const next = menuStep(event.key, items.indexOf(document.activeElement as HTMLButtonElement), items.length)
            if (next === null) return
            event.preventDefault()
            items[next]!.focus({ preventScroll: true })
          }
          const onDown = (event: PointerEvent) => {
            if (event.target instanceof Node && node.contains(event.target)) return
            if (event.target instanceof Element && event.target.closest("[data-menu-anchor]") !== null) return
            Queue.offerUnsafe(queue, "outside")
          }
          node.addEventListener("keydown", onKey)
          document.addEventListener("pointerdown", onDown, true)
          return () => {
            node.removeEventListener("keydown", onKey)
            document.removeEventListener("pointerdown", onDown, true)
          }
        }),
        (stop) =>
          Effect.sync(() => {
            stop()
            const active = document.activeElement
            if (active !== null && active !== document.body && !node.contains(active)) return
            const stage = document.querySelector<HTMLElement>(".stage")
            if (stage !== null) focusQuietly(stage)
          })
      )
    )
)

export const TrackMenuAnchor = Mount.makeStream(
  "TrackMenuAnchor",
  {},
  (node: HTMLElement) =>
    Stream.callback<{ readonly x: number; readonly y: number; readonly width: number; readonly height: number }>((queue) =>
      Effect.acquireRelease(
        Effect.sync(() => {
          const onClick = () => {
            const stage = document.querySelector<HTMLElement>(".stage")
            if (stage === null) return
            const room = stage.getBoundingClientRect()
            const own = node.getBoundingClientRect()
            Queue.offerUnsafe(queue, {
              x: own.left - room.left,
              y: own.top - room.top - 4,
              width: room.width,
              height: room.height
            })
          }
          node.addEventListener("click", onClick)
          return () => node.removeEventListener("click", onClick)
        }),
        (stop) => Effect.sync(stop)
      )
    )
)

export const menuGap = 8

export const placeMenu = (
  at: { readonly x: number; readonly y: number },
  size: { readonly width: number; readonly height: number },
  room: { readonly width: number; readonly height: number },
  above: number = at.y
): { readonly left: number; readonly top: number } => {
  const left = Math.max(menuGap, Math.min(at.x, room.width - size.width - menuGap))
  const top = at.y + size.height + menuGap <= room.height ? at.y : Math.max(menuGap, Math.min(above - size.height, room.height - size.height - menuGap))
  return { left, top }
}

const rowOf = (id: string): HTMLElement | null =>
  document.querySelector<HTMLElement>(`.panel-left .row[data-id="${CSS.escape(id)}"]`)

export const RowMenu = Mount.makeStream(
  "RowMenu",
  { args: { x: Schema.Number, y: Schema.Number, row: Schema.String, fromKey: Schema.Boolean } },
  (node: HTMLElement, args) =>
    Stream.callback<"outside">((queue) =>
      Effect.acquireRelease(
        Effect.sync(() => {
          const place = () => {
            const box = { width: node.offsetWidth, height: node.offsetHeight }
            const row = args.fromKey ? rowOf(args.row)?.getBoundingClientRect() : undefined
            const at = row === undefined ? { x: args.x, y: args.y } : { x: row.left + 24, y: row.bottom }
            const spot = placeMenu(at, box, { width: window.innerWidth, height: window.innerHeight }, row?.top ?? at.y)
            node.style.left = `${spot.left}px`
            node.style.top = `${spot.top}px`
            node.style.transformOrigin = `${Math.min(Math.max(at.x - spot.left, 0), box.width)}px ${spot.top < at.y ? box.height : 0}px`
            node.style.visibility = "visible"
          }
          place()
          menuItems(node)[0]?.focus({ preventScroll: true })
          const onKey = (event: KeyboardEvent) => {
            const items = menuItems(node)
            if (items.length === 0) return
            const next = menuStep(event.key, items.indexOf(document.activeElement as HTMLButtonElement), items.length)
            if (next === null) return
            event.preventDefault()
            items[next]!.focus({ preventScroll: true })
          }
          const onDown = (event: PointerEvent) => {
            if (event.target instanceof Node && node.contains(event.target)) return
            Queue.offerUnsafe(queue, "outside")
          }
          const onLeave = () => Queue.offerUnsafe(queue, "outside")
          node.addEventListener("keydown", onKey)
          document.addEventListener("pointerdown", onDown, true)
          window.addEventListener("resize", onLeave)
          return () => {
            node.removeEventListener("keydown", onKey)
            document.removeEventListener("pointerdown", onDown, true)
            window.removeEventListener("resize", onLeave)
          }
        }),
        (stop) =>
          Effect.sync(() => {
            stop()
            const active = document.activeElement
            if (active !== null && active !== document.body && !node.contains(active)) return
            const main = rowOf(args.row)?.querySelector<HTMLElement>(".row-main")
            if (main === null || main === undefined) return
            if (args.fromKey) main.focus({ preventScroll: true })
            else focusQuietly(main)
          })
      )
    )
)

const nextFrame = Effect.callback<void>((resume) => {
  const id = requestAnimationFrame(() => resume(Effect.void))
  return Effect.sync(() => cancelAnimationFrame(id))
})

const transitionsEnd = (node: HTMLElement) =>
  Effect.promise(() =>
    Promise.allSettled(
      node.getAnimations({ subtree: true }).filter((animation) => animation instanceof CSSTransition).map((animation) => animation.finished)
    )
  )

export const AwaitExit = Mount.makeStream(
  "AwaitExit",
  { args: { open: Schema.Boolean } },
  (node: HTMLElement, _args, changes) =>
    changes.pipe(
      Stream.switchMap(({ open }) => open ? Stream.empty : Stream.fromEffect(nextFrame.pipe(Effect.andThen(transitionsEnd(node))))),
      Stream.as("exited" as const)
    )
)

export const PlaceUnder = Mount.makeStream(
  "PlaceUnder",
  { args: { anchor: Schema.String } },
  (node: HTMLElement, args) =>
    Stream.callback<never>(() =>
      Effect.acquireRelease(
        Effect.sync(() => {
          const place = () => {
            const anchor = document.getElementById(args.anchor)
            if (anchor === null) return
            const box = anchor.getBoundingClientRect()
            const size = { width: node.offsetWidth, height: node.offsetHeight }
            const room = { width: window.innerWidth, height: window.innerHeight }
            const below = box.bottom + 2
            const top = below + size.height + menuGap <= room.height ? below : Math.max(menuGap, box.top - size.height - 2)
            node.style.left = `${Math.max(menuGap, Math.min(box.left, room.width - size.width - menuGap))}px`
            node.style.top = `${top}px`
            node.style.minWidth = `${box.width}px`
            node.style.visibility = "visible"
          }
          place()
          window.addEventListener("resize", place)
          document.addEventListener("scroll", place, true)
          return () => {
            window.removeEventListener("resize", place)
            document.removeEventListener("scroll", place, true)
          }
        }),
        (stop) => Effect.sync(stop)
      )
    )
)

export const ResizeColumn = Mount.makeStream(
  "ResizeColumn",
  { args: { col: Schema.Number, min: Schema.Number } },
  (node: HTMLElement, args) =>
    Stream.callback<number>((queue) =>
      Effect.acquireRelease(
        Effect.sync(() => {
          let start: { x: number; width: number; id: number } | null = null
          let frame = 0
          let next = 0
          const onDown = (event: PointerEvent) => {
            if (event.button !== 0) return
            const cell = node.parentElement
            if (cell === null) return
            event.preventDefault()
            event.stopPropagation()
            node.setPointerCapture(event.pointerId)
            start = { x: event.clientX, width: cell.getBoundingClientRect().width, id: event.pointerId }
          }
          const onMove = (event: PointerEvent) => {
            if (start === null || event.pointerId !== start.id) return
            next = Math.max(args.min, Math.round(start.width + event.clientX - start.x))
            if (frame !== 0) return
            frame = requestAnimationFrame(() => {
              frame = 0
              Queue.offerUnsafe(queue, next)
            })
          }
          const onEnd = (event: PointerEvent) => {
            if (start === null || event.pointerId !== start.id) return
            start = null
          }
          node.addEventListener("pointerdown", onDown)
          node.addEventListener("pointermove", onMove)
          node.addEventListener("pointerup", onEnd)
          node.addEventListener("pointercancel", onEnd)
          return () => {
            if (frame !== 0) cancelAnimationFrame(frame)
            node.removeEventListener("pointerdown", onDown)
            node.removeEventListener("pointermove", onMove)
            node.removeEventListener("pointerup", onEnd)
            node.removeEventListener("pointercancel", onEnd)
          }
        }),
        (stop) => Effect.sync(stop)
      )
    )
)
