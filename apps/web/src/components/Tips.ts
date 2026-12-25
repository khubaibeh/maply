import { Component, Mount, UiSchema } from "@effect/ui"
import { Html } from "@effect/ui/html"
import { Cause, Clock, Effect, FiberHandle, Queue, Schema, Stream } from "effect"
import { kbd } from "../ui/styles.ts"

const tipClass = "tip fixed inset-auto inline-flex items-center gap-2 min-h-[26px] max-w-[260px] m-0 px-2 py-1 border-0 rounded-md overflow-visible bg-tip shadow-[0_4px_12px_-2px_rgba(0,0,0,0.25)] text-tip-text font-medium text-sm leading-[1.4] [font-feature-settings:'cv11'] tracking-normal whitespace-pre-line text-pretty pointer-events-none invisible animate-[tip-in_100ms_var(--ease)] after:content-[''] after:absolute after:size-2 after:rounded-[1px] after:bg-tip after:[transform:rotate(45deg)] data-[side=down]:after:top-[-3px] data-[side=down]:after:left-[calc(var(--tip-arrow,50%)-4px)] data-[side=up]:after:bottom-[-3px] data-[side=up]:after:left-[calc(var(--tip-arrow,50%)-4px)] data-[side=left]:after:right-[-3px] data-[side=left]:after:top-[calc(var(--tip-arrow,50%)-4px)] data-[side=right]:after:left-[-3px] data-[side=right]:after:top-[calc(var(--tip-arrow,50%)-4px)] [&_.keys]:inline-flex [&_.keys]:items-center [&_.keys]:gap-[3px] [&_.kbd]:[background:linear-gradient(rgba(255,255,255,0.05),rgba(255,255,255,0.05))_padding-box,linear-gradient(var(--tip),var(--tip))_padding-box,linear-gradient(180deg,rgba(255,255,255,0.26),rgba(255,255,255,0.03))_border-box] [&_.kbd]:text-tip-text"

const tipGap = 6
const tipMargin = 8
export const tipDelay = 450
export const tipWarm = 300

export const TipSide = Schema.Literals(["down", "down-start", "down-end", "up", "up-start", "up-end", "left", "right"])
export type TipSide = typeof TipSide.Type

const TipAnchor = Schema.Struct({
  text: Schema.String,
  side: TipSide,
  x: Schema.Number,
  y: Schema.Number,
  width: Schema.Number,
  height: Schema.Number
})
type TipAnchor = typeof TipAnchor.Type

interface Size {
  readonly width: number
  readonly height: number
}

export interface TipSpot {
  readonly left: number
  readonly top: number
  readonly side: "down" | "up" | "left" | "right"
}

const clamp = (value: number, lo: number, hi: number): number => hi < lo ? lo : Math.min(hi, Math.max(lo, value))

export const sideOf = (raw: string | undefined): TipSide => TipSide.literals.find((side) => side === raw) ?? "down"

const placeTip = (anchor: Omit<TipAnchor, "text">, size: Size, room: Size): TipSpot => {
  const [main, align] = anchor.side.split("-") as ["down" | "up" | "left" | "right", "start" | "end" | undefined]
  const below = anchor.y + anchor.height + tipGap
  const above = anchor.y - tipGap - size.height
  const before = anchor.x - tipGap - size.width
  const after = anchor.x + anchor.width + tipGap
  const fitsDown = below + size.height <= room.height - tipMargin
  const fitsUp = above >= tipMargin
  const fitsLeft = before >= tipMargin
  const fitsRight = after + size.width <= room.width - tipMargin
  if (main === "left" || main === "right") {
    const side = main === "left" ? (fitsLeft || !fitsRight ? "left" : "right") : (fitsRight || !fitsLeft ? "right" : "left")
    const left = side === "left" ? before : after
    const top = anchor.y + (anchor.height - size.height) / 2
    return {
      side,
      left: clamp(left, tipMargin, room.width - size.width - tipMargin),
      top: clamp(top, tipMargin, room.height - size.height - tipMargin)
    }
  }
  const side = main === "up" ? (fitsUp || !fitsDown ? "up" : "down") : (fitsDown || !fitsUp ? "down" : "up")
  const top = side === "up" ? above : below
  const left = align === "start" ? anchor.x : align === "end" ? anchor.x + anchor.width - size.width : anchor.x + (anchor.width - size.width) / 2
  return {
    side,
    left: clamp(left, tipMargin, room.width - size.width - tipMargin),
    top: clamp(top, tipMargin, room.height - size.height - tipMargin)
  }
}

type TipEvent = { readonly kind: "show"; readonly tip: TipAnchor } | { readonly kind: "hide" }

const modifierGlyphs = new Set(["⌘", "⇧", "⌥", "⌃"])

export const keyChips = (keys: string): ReadonlyArray<string> => {
  const chars = Array.from(keys)
  let at = 0
  while (at < chars.length - 1 && modifierGlyphs.has(chars[at]!)) at++
  return [...chars.slice(0, at), ...chars.slice(at).join("").split(/(?<=[^+])\+/).filter((part) => part !== "")]
}

export const tipParts = (text: string): { readonly label: string; readonly keys: ReadonlyArray<string> } => {
  const at = text.lastIndexOf("  ")
  const keys = at < 0 ? "" : text.slice(at + 2).trim()
  return keys === "" || keys.length > 14 || /\s/.test(keys) ? { label: text, keys: [] } : { label: text.slice(0, at), keys: keyChips(keys) }
}

const anchorOf = (target: EventTarget | null): HTMLElement | null =>
  target instanceof Element ? target.closest<HTMLElement>("[data-tip]") : null

const readTip = (node: HTMLElement): TipAnchor | null => {
  const text = node.dataset.tip
  if (text === undefined || text === "") return null
  const box = node.getBoundingClientRect()
  if (box.width === 0 && box.height === 0) return null
  return { text, side: sideOf(node.dataset.tipSide), x: box.left, y: box.top, width: box.width, height: box.height }
}

export const TrackTips = Mount.makeStream(
  "TrackTips",
  {},
  (_node: HTMLElement) =>
    Stream.callback<TipEvent>((queue) =>
      Effect.gen(function*() {
        const wait = yield* FiberHandle.makeRuntime<never>()
        const later = (effect: Effect.Effect<void>) => {
          wait(Effect.catchCause(effect, (cause) => Cause.hasInterruptsOnly(cause) ? Effect.void : Effect.logError("tooltip wait failed", cause)))
        }
        const clock = yield* Clock.Clock
        const ms = () => Number(clock.monotonicTimeNanosUnsafe()) / 1e6
        return yield* Effect.acquireRelease(
          Effect.sync(() => {
            let current: HTMLElement | null = null
            let pending: HTMLElement | null = null
            let visible = false
            let hiddenAt = -Infinity
            const stopTimer = () => {
              pending = null
            }
            const show = (node: HTMLElement) => {
              stopTimer()
              const tip = readTip(node)
              if (tip === null) return
              Queue.offerUnsafe(queue, { kind: "show", tip })
              visible = true
            }
            const hide = () => {
              stopTimer()
              if (current === null) return
              current = null
              if (!visible) return
              visible = false
              hiddenAt = ms()
              Queue.offerUnsafe(queue, { kind: "hide" })
            }
            const begin = (node: HTMLElement, now: boolean) => {
              if (current === node) return
              hide()
              current = node
              const warm = ms() - hiddenAt < tipWarm
              if (now || warm) show(node)
              else {
                pending = node
                later(Effect.andThen(
                  Effect.sleep(tipDelay),
                  Effect.sync(() => {
                    if (pending === node && current === node) show(node)
                  })
                ))
              }
            }
            const onOver = (event: PointerEvent) => {
              if (event.pointerType === "touch") return
              const node = anchorOf(event.target)
              if (node === null) return
              if (event.buttons !== 0) return
              begin(node, false)
            }
            const onOut = (event: PointerEvent) => {
              if (current === null) return
              const next = event.relatedTarget
              if (next instanceof Node && current.contains(next)) return
              hide()
            }
            const onFocus = (event: FocusEvent) => {
              const node = anchorOf(event.target)
              if (node === null || node !== event.target) return
              if (!node.matches(":focus-visible")) return
              begin(node, true)
            }
            const onBlur = (event: FocusEvent) => {
              if (current !== null && event.target === current) hide()
            }
            const onKey = (event: KeyboardEvent) => {
              if (event.key === "Escape") hide()
            }
            const onDown = () => {
              hide()
              hiddenAt = -Infinity
            }
            const watch = new MutationObserver((records) => {
              if (current !== null && !current.isConnected) {
                hide()
                return
              }
              for (const record of records) {
                if (record.type !== "attributes") continue
                const node = record.target
                if (!(node instanceof HTMLElement)) continue
                if (node === current) {
                  if (!visible) continue
                  const tip = readTip(node)
                  if (tip !== null) {
                    Queue.offerUnsafe(queue, { kind: "show", tip })
                    visible = true
                  } else hide()
                } else if (node === document.activeElement && node.dataset.tip !== undefined && node.matches(":focus-visible")) {
                  begin(node, true)
                }
              }
            })
            watch.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ["data-tip"] })
            const options = { capture: true, passive: true } as const
            document.addEventListener("pointerover", onOver, options)
            document.addEventListener("pointerout", onOut, options)
            document.addEventListener("focusin", onFocus, options)
            document.addEventListener("focusout", onBlur, options)
            document.addEventListener("keydown", onKey, options)
            document.addEventListener("pointerdown", onDown, options)
            document.addEventListener("wheel", hide, options)
            window.addEventListener("scroll", hide, options)
            window.addEventListener("blur", hide)
            return () => {
              stopTimer()
              watch.disconnect()
              document.removeEventListener("pointerover", onOver, options)
              document.removeEventListener("pointerout", onOut, options)
              document.removeEventListener("focusin", onFocus, options)
              document.removeEventListener("focusout", onBlur, options)
              document.removeEventListener("keydown", onKey, options)
              document.removeEventListener("pointerdown", onDown, options)
              document.removeEventListener("wheel", hide, options)
              window.removeEventListener("scroll", hide, options)
              window.removeEventListener("blur", hide)
            }
          }),
          (stop) => Effect.sync(stop)
        )
      })
    )
)

export const PlaceTip = Mount.make(
  "PlaceTip",
  { args: { x: Schema.Number, y: Schema.Number, width: Schema.Number, height: Schema.Number, side: TipSide } },
  (node: HTMLElement, args, changes) => {
    const place = (anchor: typeof args) =>
      Effect.sync(() => {
        const box = node.getBoundingClientRect()
        const spot = placeTip(anchor, box, { width: window.innerWidth, height: window.innerHeight })
        node.style.left = `${spot.left}px`
        node.style.top = `${spot.top}px`
        node.dataset.side = spot.side
        const arrow = spot.side === "up" || spot.side === "down"
          ? Math.min(Math.max(anchor.x + anchor.width / 2 - spot.left, 10), box.width - 10)
          : Math.min(Math.max(anchor.y + anchor.height / 2 - spot.top, 10), box.height - 10)
        node.style.setProperty("--tip-arrow", `${arrow}px`)
        node.style.visibility = "visible"
      })
    return place(args).pipe(
      Effect.andThen(Stream.runForEach(changes, place)),
      Effect.as(Component.noop)
    )
  }
)

export const TipLayerMessage = UiSchema.TaggedEnum({
  EnteredTip: { tip: TipAnchor },
  LeftTip: {}
})

const TipLayerDef = Html.component({
  name: "TipLayer",
  model: Schema.Struct({ tip: Schema.NullOr(TipAnchor) }),
  message: TipLayerMessage,
  restore: false
})

export const TipLayer = TipLayerDef.make({
  init: () => ({ tip: null }),
  update: {
    EnteredTip: ($, { tip }) => $.evolve({ tip }),
    LeftTip: ($) => $.model.tip === null ? $.model : $.evolve({ tip: null })
  },
  view: (h, model) => {
    const parts = model.tip === null ? null : tipParts(model.tip.text)
    return h.div.class("tips").attr("aria-hidden", "true").onMount(
      TrackTips().pipe(Mount.map((event) => event.kind === "show" ? TipLayerMessage.EnteredTip({ tip: event.tip }) : TipLayerMessage.LeftTip()))
    ).children(
      model.tip !== null &&
        h.div
          .key("tip")
          .class(tipClass)
          .attr("role", "tooltip")
          .popover("manual", true)
          .onMount(PlaceTip({ x: model.tip.x, y: model.tip.y, width: model.tip.width, height: model.tip.height, side: model.tip.side }))
          .children(
            parts!.label,
            parts!.keys.length > 0 &&
              h.span.class("keys").children(parts!.keys.map((key, index) => h.span.key(String(index)).class(kbd()).children(key)))
          )
    )
  }
})
