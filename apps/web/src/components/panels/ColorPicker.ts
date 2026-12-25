import { Command, Component, Mount, UiSchema } from "@effect/ui"
import { Html, HtmlSubscription } from "@effect/ui/html"
import { makeSelect } from "@effect/ui-kit"
import { Effect, Queue, Schema, Stream } from "effect"
import { Icon } from "../Icon.ts"
import { MenuSelect } from "../MenuSelect.ts"
import { btn, chip, field } from "../../ui/styles.ts"
import { type ColorMode, formatColor, type Hsva, hexToRgba, hsvToHex, hsvToRgb, modeError, parseColorText, rgbaToHex, rgbToHsv, swatchClass, swatches } from "./color.ts"

const Area = Schema.Literals(["pad", "hue", "alpha"])
type Area = typeof Area.Type

const Mode = Schema.Literals(["hex", "rgb", "hsl"])

const modeLabels: Record<ColorMode, string> = { hex: "Hex", rgb: "RGB", hsl: "HSL" }

const modeItems = (["hex", "rgb", "hsl"] as const).map((mode) => ({ value: mode, label: modeLabels[mode] }))

const ModeSelect = makeSelect({ value: Mode })

export const ColorPickerMessage = UiSchema.TaggedEnum({
  DraggedArea: { area: Area, x: Schema.Number, y: Schema.Number, phase: Schema.Literals(["start", "move", "end"]) },
  PressedAreaKey: { area: Area, key: Schema.String, shift: Schema.Boolean },
  UpdatedDraft: { value: Schema.String },
  CommittedDraft: {},
  CancelledDraft: {},
  UpdatedAlphaDraft: { value: Schema.String },
  CommittedAlpha: {},
  CancelledAlpha: {},
  RequestedOpenModeSelect: {},
  RequestedCloseModeSelect: {},
  PickedMode: { mode: Mode },
  ClickedSwatch: { color: Schema.String },
  ClickedNoColor: {},
  ClickedEyedropper: {},
  CompletedPickScreen: { value: Schema.NullOr(Schema.String) },
  DismissedPicker: {},
  PressedEscape: {}
})

export const ColorPickerEvents = UiSchema.TaggedEnum({
  Picked: { value: Schema.String, session: Schema.Number },
  RequestedClose: {}
})

interface EyeDropperLike {
  open: () => Promise<{ readonly sRGBHex: string }>
}

const eyeDropper = (): (new() => EyeDropperLike) | undefined =>
  (globalThis as { EyeDropper?: new() => EyeDropperLike }).EyeDropper

export class PickScreenColor extends Command.Service<PickScreenColor>()("panels/PickScreenColor", {
  success: ColorPickerMessage,
  mode: "switch"
}) {
  static readonly layer = this.toLayer(Effect.succeed(() =>
    Effect.tryPromise(() => {
      const Dropper = eyeDropper()
      return Dropper === undefined ? Promise.reject(new Error("no eyedropper")) : new Dropper().open()
    }).pipe(
      Effect.match({
        onSuccess: (result) => ColorPickerMessage.CompletedPickScreen({ value: hexToRgba(result.sRGBHex) === null ? null : result.sRGBHex.toLowerCase() }),
        onFailure: () => ColorPickerMessage.CompletedPickScreen({ value: null })
      })
    )
  ))
}

const pickerGap = 8

const cpkRoot = "cpk fixed inset-auto w-[252px] m-0 p-2 border border-transparent rounded-2xl overflow-visible [background:linear-gradient(var(--raised),var(--raised))_padding-box,linear-gradient(180deg,var(--pop-top),var(--pop-bot))_border-box] shadow-(--sh-pop) text-text text-sm invisible [transition:opacity_var(--dur-pop)_var(--ease),transform_var(--dur-pop)_var(--ease)] [&:popover-open]:flex [&:popover-open]:flex-col [&:popover-open]:gap-2.5 [&:popover-open]:starting:opacity-0 [&:popover-open]:starting:motion-safe:[transform:scale(0.96)] key-input:transition-none!"
const cpkSv = "cpk-sv relative h-[150px] rounded-lg [background:linear-gradient(to_top,#000000,rgba(0,0,0,0)),linear-gradient(to_right,#ffffff,var(--h))] shadow-[inset_0_0_0_1px_rgba(0,0,0,0.08)] outline-none cursor-crosshair touch-none focus-visible:shadow-[inset_0_0_0_1px_rgba(0,0,0,0.08),0_0_0_2px_var(--raised),0_0_0_3.5px_var(--ff-line)] [&.off]:[filter:grayscale(1)] [&.off]:opacity-30"
const cpkBar = "cpk-bar relative h-2.5 rounded-full shadow-[inset_0_0_0_1px_rgba(0,0,0,0.08)] outline-none cursor-pointer touch-none focus-visible:shadow-[inset_0_0_0_1px_rgba(0,0,0,0.08),0_0_0_2px_var(--raised),0_0_0_3.5px_var(--ff-line)]"
const cpkAlpha = "cpk-alpha [background:linear-gradient(to_right,rgba(0,0,0,0),var(--c)),repeating-conic-gradient(#d4d4d4_0_25%,#ffffff_0_50%)_0_0/8px_8px] [&.off]:opacity-30 [&.off]:pointer-events-none"
const cpkMark = "absolute w-3.5 h-3.5 border-2 border-solid border-[#ffffff] rounded-full bg-(--c) [transform:translate(-50%,-50%)] pointer-events-none"
const cpkDot = `${cpkMark} shadow-[0_0_0_1px_rgba(0,0,0,0.25),0_1px_3px_rgba(0,0,0,0.35)]`
const cpkThumb = `${cpkMark} top-1/2 shadow-[0_0_0_1px_rgba(0,0,0,0.25),0_1px_3px_rgba(0,0,0,0.3)] [&.drag]:w-[18px] [&.drag]:h-[18px] [&.drag]:shadow-[0_0_0_1px_rgba(0,0,0,0.25),0_2px_6px_rgba(0,0,0,0.35)]`
const cpkBubble = "absolute z-2 inline-flex items-center h-[26px] px-2 rounded-md shadow-[0_4px_12px_-2px_rgba(0,0,0,0.25)] text-sm font-medium whitespace-nowrap pointer-events-none [transform:translateX(-50%)] after:content-[''] after:absolute after:left-[calc(50%_-_4px)] after:w-2 after:h-2 after:rounded-[1px] after:[background:inherit] after:[transform:rotate(45deg)]"
const cpkTip = `${cpkBubble} bottom-[calc(100%_+_10px)] bg-(--tip) [color:var(--tip-text)] after:bottom-[-3px]`
const cpkErr = `${cpkBubble} top-[calc(100%_+_8px)] left-1/2 bg-(--bad) [color:#ffffff] after:top-[-3px]`
const cpkIn = "cpk-in grid grid-cols-[68px_minmax(0,1fr)_64px] gap-1.5 [&_.field]:gap-1.5"
const cpkNoColor = "inline-flex items-center justify-center gap-[5px] h-5 min-w-[26px] px-1.5 border-0 rounded-md bg-transparent text-text-2 text-xs font-medium whitespace-nowrap transition-[background-color,color] duration-[120ms] ease-(--ease)"

export const PlacePicker = Mount.makeStream(
  "PlacePicker",
  { args: { anchor: Schema.String } },
  (node: HTMLElement, args) =>
    Stream.callback<"outside">((queue) =>
      Effect.acquireRelease(
        Effect.sync(() => {
          const place = () => {
            const anchor = document.getElementById(args.anchor)
            if (anchor === null) return
            const box = anchor.getBoundingClientRect()
            const panel = anchor.closest(".panel-right")?.getBoundingClientRect()
            const width = node.offsetWidth
            const height = node.offsetHeight
            const right = panel === undefined ? box.left : panel.left
            const left = Math.max(pickerGap, right - width - pickerGap)
            const top = Math.max(pickerGap, Math.min(box.top - 12, window.innerHeight - height - pickerGap))
            node.style.left = `${left}px`
            node.style.top = `${top}px`
            node.style.transformOrigin = `${width}px ${Math.min(Math.max(box.top + box.height / 2 - top, 0), height)}px`
            node.style.visibility = "visible"
          }
          place()
          const onDown = (event: PointerEvent) => {
            const target = event.target
            if (!(target instanceof Node) || node.contains(target)) return
            const anchor = document.getElementById(args.anchor)
            if (anchor !== null && anchor.contains(target)) return
            Queue.offerUnsafe(queue, "outside")
          }
          const onResize = () => Queue.offerUnsafe(queue, "outside")
          document.addEventListener("pointerdown", onDown, true)
          window.addEventListener("resize", onResize)
          document.addEventListener("scroll", place, true)
          return () => {
            document.removeEventListener("pointerdown", onDown, true)
            window.removeEventListener("resize", onResize)
            document.removeEventListener("scroll", place, true)
          }
        }),
        (stop) => Effect.sync(stop)
      )
    )
)

const Drag = Schema.Struct({ x: Schema.Number, y: Schema.Number, phase: Schema.Literals(["start", "move", "end"]) })

export const TrackColorDrag = Mount.makeStream(
  "TrackColorDrag",
  {},
  (node: HTMLElement) =>
    Stream.callback<typeof Drag.Type>((queue) =>
      Effect.acquireRelease(
        Effect.sync(() => {
          let pointer: number | null = null
          let frame = 0
          let last: typeof Drag.Type | null = null
          const at = (event: PointerEvent, phase: "start" | "move" | "end") => {
            const box = node.getBoundingClientRect()
            const x = box.width === 0 ? 0 : Math.min(1, Math.max(0, (event.clientX - box.left) / box.width))
            const y = box.height === 0 ? 0 : Math.min(1, Math.max(0, (event.clientY - box.top) / box.height))
            return { x, y, phase }
          }
          const onDown = (event: PointerEvent) => {
            if (event.button !== 0 || pointer !== null) return
            event.preventDefault()
            node.focus({ preventScroll: true })
            node.setPointerCapture(event.pointerId)
            pointer = event.pointerId
            Queue.offerUnsafe(queue, at(event, "start"))
          }
          const onMove = (event: PointerEvent) => {
            if (event.pointerId !== pointer) return
            last = at(event, "move")
            if (frame !== 0) return
            frame = requestAnimationFrame(() => {
              frame = 0
              if (last !== null) Queue.offerUnsafe(queue, last)
              last = null
            })
          }
          const onEnd = (event: PointerEvent) => {
            if (event.pointerId !== pointer) return
            pointer = null
            if (frame !== 0) cancelAnimationFrame(frame)
            frame = 0
            last = null
            Queue.offerUnsafe(queue, at(event, "end"))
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

const Live = Schema.Struct({ h: Schema.Number, s: Schema.Number, v: Schema.Number, a: Schema.Number })

const ColorPickerDef = Html.component({
  name: "ColorPicker",
  props: Schema.Struct({
    value: Schema.NullOr(Schema.String),
    allowNone: Schema.Boolean,
    disabled: Schema.Boolean,
    anchor: Schema.String,
    label: Schema.String
  }),
  model: Schema.Struct({
    hue: Schema.Number,
    live: Schema.NullOr(Live),
    drag: Schema.NullOr(Area),
    session: Schema.Number,
    mode: Mode,
    modeOpen: Schema.Boolean,
    draft: Schema.NullOr(Schema.String),
    alphaDraft: Schema.NullOr(Schema.String),
    error: Schema.Boolean,
    picking: Schema.Boolean
  }),
  message: ColorPickerMessage,
  events: ColorPickerEvents
})

type PickerModel = typeof ColorPickerDef.model.Type

const arrowKeys = new Set(["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"])

const fallbackHue = 220

const colorOf = (model: PickerModel, value: string | null): Hsva | null => {
  if (model.live !== null) return model.live
  const rgba = value === null ? null : hexToRgba(value)
  if (rgba === null) return null
  const hsv = rgbToHsv(rgba)
  return { ...hsv, h: hsv.s > 0 && hsv.v > 0 ? hsv.h : model.hue }
}

const startColor = (model: PickerModel, value: string | null): Hsva =>
  colorOf(model, value) ?? { h: model.hue, s: 1, v: 1, a: 1 }

const moved = (color: Hsva, area: Area, x: number, y: number): Hsva =>
  area === "pad" ? { ...color, s: x, v: 1 - y } : area === "hue" ? { ...color, h: Math.min(359.99, x * 360) } : { ...color, a: x }

const nudged = (color: Hsva, area: Area, key: string, shift: boolean): Hsva | null => {
  const step = shift ? 10 : 1
  const sign = key === "ArrowRight" || key === "ArrowUp" ? 1 : key === "ArrowLeft" || key === "ArrowDown" ? -1 : 0
  if (sign === 0) return null
  const clamp = (value: number) => Math.min(1, Math.max(0, value))
  if (area === "hue") return { ...color, h: Math.min(359.99, Math.max(0, color.h + sign * step)) }
  if (area === "alpha") return { ...color, a: clamp(color.a + (sign * step) / 100) }
  return key === "ArrowLeft" || key === "ArrowRight" ? { ...color, s: clamp(color.s + (sign * step) / 100) } : { ...color, v: clamp(color.v + (sign * step) / 100) }
}

const alphaOf = (raw: string): number | null => {
  const value = Number(raw.trim().replace(/%$/, ""))
  return Number.isFinite(value) && value >= 0 && value <= 100 ? value / 100 : null
}

const percent = (alpha: number): string => String(Math.round(alpha * 100))

export const ColorPickerNoDeps = ColorPickerDef.make({
  init: ($) => {
    const rgba = $.props.value === null ? null : hexToRgba($.props.value)
    const hsv = rgba === null ? null : rgbToHsv(rgba)
    return {
      hue: hsv !== null && hsv.s > 0 ? hsv.h : fallbackHue,
      live: null,
      drag: null,
      session: 0,
      mode: "hex" as const,
      modeOpen: false,
      draft: null,
      alphaDraft: null,
      error: false,
      picking: false
    }
  },
  update: {
    DraggedArea: ($, { area, x, y, phase }) => {
      if ($.props.disabled) return $.model
      const base = phase === "start" ? startColor($.model, $.props.value) : $.model.live ?? startColor($.model, $.props.value)
      const next = moved(base, area, x, y)
      const value = hsvToHex(next)
      if (phase === "end") {
        return $.evolve({ live: null, drag: null, hue: next.h, session: (n) => n + 1, draft: null, error: false })
          .emit(ColorPickerEvents.Picked({ value, session: $.model.session }))
      }
      return $.evolve({ live: next, drag: area, draft: null, error: false }).emit(ColorPickerEvents.Picked({ value, session: $.model.session }))
    },
    PressedAreaKey: ($, { area, key, shift }) => {
      if ($.props.disabled) return $.model
      const next = nudged(startColor($.model, $.props.value), area, key, shift)
      if (next === null) return $.model
      return $.evolve({ hue: next.h, draft: null, error: false }).emit(ColorPickerEvents.Picked({ value: hsvToHex(next), session: $.model.session }))
    },
    UpdatedDraft: ($, { value }) => $.evolve({ draft: value, error: false }),
    CommittedDraft: ($) => {
      const draft = $.model.draft
      if (draft === null) return $.model
      if ($.props.disabled || draft.trim() === "") return $.evolve({ draft: null, error: false })
      const alpha = colorOf($.model, $.props.value)?.a ?? 1
      const rgba = parseColorText($.model.mode, draft, alpha)
      if (rgba === null) return $.evolve({ error: true })
      const hsv = rgbToHsv(rgba)
      return $.evolve({ draft: null, error: false, hue: hsv.s > 0 ? hsv.h : $.model.hue, session: (n) => n + 1 })
        .emit(ColorPickerEvents.Picked({ value: rgbaToHex(rgba), session: -1 }))
    },
    CancelledDraft: ($) =>
      $.model.draft === null && !$.model.error ? $.emit(ColorPickerEvents.RequestedClose()) : $.evolve({ draft: null, error: false }),
    UpdatedAlphaDraft: ($, { value }) => $.evolve({ alphaDraft: value }),
    CommittedAlpha: ($) => {
      const draft = $.model.alphaDraft
      if (draft === null) return $.model
      const color = colorOf($.model, $.props.value)
      const alpha = alphaOf(draft)
      if ($.props.disabled || color === null || alpha === null) return $.evolve({ alphaDraft: null })
      return $.evolve({ alphaDraft: null, session: (n) => n + 1 })
        .emit(ColorPickerEvents.Picked({ value: hsvToHex({ ...color, a: alpha }), session: -1 }))
    },
    CancelledAlpha: ($) => $.model.alphaDraft === null ? $.emit(ColorPickerEvents.RequestedClose()) : $.evolve({ alphaDraft: null }),
    RequestedOpenModeSelect: ($) => $.evolve({ modeOpen: true }),
    RequestedCloseModeSelect: ($) => $.evolve({ modeOpen: false }),
    PickedMode: ($, { mode }) => $.evolve({ mode, draft: null, error: false }),
    ClickedSwatch: ($, { color }) => {
      if ($.props.disabled) return $.model
      const current = colorOf($.model, $.props.value)
      const rgba = hexToRgba(color)
      if (rgba === null) return $.model
      const value = rgbaToHex({ ...rgba, a: current?.a ?? 1 })
      const hsv = rgbToHsv(rgba)
      return $.evolve({ hue: hsv.s > 0 ? hsv.h : $.model.hue, draft: null, error: false, session: (n) => n + 1 })
        .emit(ColorPickerEvents.Picked({ value, session: -1 }))
    },
    ClickedNoColor: ($) =>
      $.props.disabled || $.props.value === "none"
        ? $.model
        : $.evolve({ draft: null, error: false, session: (n) => n + 1 }).emit(ColorPickerEvents.Picked({ value: "none", session: -1 })),
    ClickedEyedropper: ($) =>
      $.props.disabled || $.model.picking || eyeDropper() === undefined ? $.model : $.evolve({ picking: true }).run(PickScreenColor.make()),
    CompletedPickScreen: ($, { value }) => {
      if (value === null || $.props.disabled) return $.evolve({ picking: false })
      const rgba = hexToRgba(value)!
      const alpha = colorOf($.model, $.props.value)?.a ?? 1
      const hsv = rgbToHsv(rgba)
      return $.evolve({ picking: false, hue: hsv.s > 0 ? hsv.h : $.model.hue, draft: null, error: false, session: (n) => n + 1 })
        .emit(ColorPickerEvents.Picked({ value: rgbaToHex({ ...rgba, a: alpha }), session: -1 }))
    },
    DismissedPicker: ($) => $.emit(ColorPickerEvents.RequestedClose()),
    PressedEscape: ($) => $.emit(ColorPickerEvents.RequestedClose())
  },
  subscriptions: ($) => [
    !$.model.modeOpen &&
    HtmlSubscription.onDocument(
      "keydown",
      (key) => key.key === "Escape" && !key.editable && !key.composing && !key.defaultPrevented ? ColorPickerMessage.PressedEscape() : undefined,
      { capture: true, preventDefault: true }
    )
  ],
  view: (h, model) => {
    const props = h.props
    const color = colorOf(model, props.value)
    const none = props.value === "none"
    const shown = color ?? { h: model.hue, s: 0, v: 0, a: 1 }
    const solid = hsvToHex({ ...shown, a: 1 })
    const pure = hsvToHex({ h: shown.h, s: 1, v: 1, a: 1 })
    const rgba = hsvToRgb(shown)
    const text = model.draft ?? (color === null ? "" : formatColor(model.mode, rgba))
    const alphaText = model.alphaDraft ?? (color === null ? "" : percent(shown.a))
    const canDrop = eyeDropper() !== undefined
    const area = (name: Area, label: string, value: number, max: number, unit: string) =>
      ({
        role: "slider",
        tabindex: props.disabled ? "-1" : "0",
        "aria-label": label,
        "aria-valuemin": "0",
        "aria-valuemax": String(max),
        "aria-valuenow": String(Math.round(value)),
        "aria-valuetext": `${Math.round(value)}${unit}`,
        "data-area": name
      }) as const
    return h.div
      .class(cpkRoot)
      .attrs({ role: "dialog", "aria-label": `${props.label} color`, style: color === null ? "--h:#808080;--c:#d4d4d4" : `--h:${pure};--c:${solid}` })
      .popover("manual", true)
      .onMount(PlacePicker({ anchor: props.anchor }).pipe(Mount.map(() => ColorPickerMessage.DismissedPicker())))
      .children(
        h.div
          .class(cpkSv, color === null && "off")
          .attrs(area("pad", `${props.label} saturation and brightness`, shown.s * 100, 100, "%"))
          .on("keydown", ({ key, shift }) => arrowKeys.has(key) ? ColorPickerMessage.PressedAreaKey({ area: "pad", key, shift }) : undefined, { preventDefault: true })
          .onMount(TrackColorDrag().pipe(Mount.map(({ x, y, phase }) => ColorPickerMessage.DraggedArea({ area: "pad", x, y, phase }))))
          .children(
            color !== null &&
              h.span.class(cpkDot, model.drag === "pad" && "drag").attrs({ style: `left:${shown.s * 100}%;top:${(1 - shown.v) * 100}%` })
          ),
        h.div.class("flex items-center gap-2").children(
          h.button
            .class(btn({ icon: true }), model.picking && "on")
            .attrs({
              type: "button",
              "aria-label": "Pick a color from the screen",
              "aria-pressed": model.picking ? "true" : "false",
              "data-tip": canDrop ? "Pick from the screen" : "This browser can't pick from the screen"
            })
            .disabled(props.disabled || !canDrop)
            .on("click", ColorPickerMessage.ClickedEyedropper())
            .children(Icon(h, "pipette")),
          h.div.class("flex flex-1 flex-col gap-2.5 p-[0_6px]").children(
            h.div
              .class(`${cpkBar} [background:linear-gradient(to_right,#ff0000,#ffff00_16.66%,#00ff00_33.33%,#00ffff_50%,#0000ff_66.66%,#ff00ff_83.33%,#ff0000)]`)
              .attrs(area("hue", `${props.label} hue`, shown.h, 360, "°"))
              .on("keydown", ({ key, shift }) => arrowKeys.has(key) ? ColorPickerMessage.PressedAreaKey({ area: "hue", key, shift }) : undefined, { preventDefault: true })
              .onMount(TrackColorDrag().pipe(Mount.map(({ x, y, phase }) => ColorPickerMessage.DraggedArea({ area: "hue", x, y, phase }))))
              .children(
                model.drag === "hue" && h.span.class(cpkTip).attrs({ style: `left:${(shown.h / 360) * 100}%` }).children(`${Math.round(shown.h)}°`),
                color !== null &&
                  h.span.class(cpkThumb, model.drag === "hue" && "drag").attrs({ style: `left:${(shown.h / 360) * 100}%;background:${pure}` })
              ),
            h.div
              .class(`${cpkBar} ${cpkAlpha}`, color === null && "off")
              .attrs(area("alpha", `${props.label} opacity`, shown.a * 100, 100, "%"))
              .on("keydown", ({ key, shift }) => arrowKeys.has(key) ? ColorPickerMessage.PressedAreaKey({ area: "alpha", key, shift }) : undefined, { preventDefault: true })
              .onMount(TrackColorDrag().pipe(Mount.map(({ x, y, phase }) => ColorPickerMessage.DraggedArea({ area: "alpha", x, y, phase }))))
              .children(
                color !== null && h.span.class(cpkThumb, model.drag === "alpha" && "drag").attrs({ style: `left:${shown.a * 100}%` })
              )
          )
        ),
        h.div.class(cpkIn).children(
          ModeSelect(h, {
            props: {
              open: model.modeOpen,
              value: model.mode,
              items: modeItems,
              disabled: props.disabled,
              modal: false,
              alignItemWithTrigger: false,
              side: "bottom",
              align: "start",
              sideOffset: 4
            },
            onEmit: {
              RequestedOpen: () => ColorPickerMessage.RequestedOpenModeSelect(),
              RequestedClose: () => ColorPickerMessage.RequestedCloseModeSelect(),
              Picked: ({ value }) => typeof value === "string" ? ColorPickerMessage.PickedMode({ mode: value }) : undefined,
              Settled: () => undefined
            },
            view: (modeSelect) => MenuSelect(h, modeSelect, { label: "Color format", items: modeItems })
          }),
          h.label.class(field({}, { color: "[&_input]:[color:inherit]" }), model.error && "err").children(
            model.mode === "hex" && h.span.class("field-tag").attr("aria-hidden", "true").children("#"),
            h.input
              .attrs({
                type: "text",
                spellcheck: "false",
                "aria-label": `${props.label} in ${modeLabels[model.mode]}`,
                "aria-invalid": model.error ? "true" : "false",
                placeholder: none ? "None" : color === null ? "Mixed" : ""
              })
              .attr("readonly", props.disabled ? "" : undefined)
              .value(text)
              .on("input", ({ value }) => ColorPickerMessage.UpdatedDraft({ value }))
              .on("keydown", ({ key }) => key === "Enter" ? ColorPickerMessage.CommittedDraft() : key === "Escape" ? ColorPickerMessage.CancelledDraft() : undefined, {
                preventDefault: true
              })
              .on("blur", ColorPickerMessage.CommittedDraft()),
            model.error && h.span.class(cpkErr).attr("role", "alert").children(modeError[model.mode])
          ),
          h.label.class(field({}, { color: "[&_input]:[color:inherit]" }), color === null && "disabled").children(
            h.input
              .attrs({
                type: "text",
                inputmode: "numeric",
                "aria-label": `${props.label} opacity in percent`,
                placeholder: "–"
              })
              .attr("readonly", props.disabled || color === null ? "" : undefined)
              .value(alphaText)
              .on("input", ({ value }) => ColorPickerMessage.UpdatedAlphaDraft({ value }))
              .on("keydown", ({ key }) => key === "Enter" ? ColorPickerMessage.CommittedAlpha() : key === "Escape" ? ColorPickerMessage.CancelledAlpha() : undefined, {
                preventDefault: true
              })
              .on("blur", ColorPickerMessage.CommittedAlpha()),
            h.span.class("unit").attr("aria-hidden", "true").children("%")
          )
        ),
        h.div.class("flex items-center justify-between min-h-5 m-[2px_0_-4px_2px] text-muted text-xs font-medium").children(
          h.span("Swatches"),
          props.allowNone &&
            h.button
              .class(chip({ box: cpkNoColor }), "cpk-nc")
              .attrs({ type: "button", "aria-pressed": none ? "true" : "false", "data-tip": "Clear the color" })
              .disabled(props.disabled)
              .on("click", ColorPickerMessage.ClickedNoColor())
              .children(h.span.class("flex-none w-3 h-3 rounded-xs [background:linear-gradient(to_top_right,transparent_calc(50%_-_0.75px),var(--bad)_50%,transparent_calc(50%_+_0.75px)),var(--field)] [box-shadow:inset_0_0_0_1px_rgba(127,127,127,0.35)]").attr("aria-hidden", "true"), "No color")
        ),
        h.div.class("grid grid-cols-[repeat(8,1fr)] gap-[10px_0] justify-items-center p-[2px_0_4px]").attrs({ role: "group", "aria-label": "Swatches" }).children(
          swatches.map((swatch) =>
            h.button
              .key(swatch)
              .class(swatchClass)
              .attrs({
                type: "button",
                style: `background:${swatch}`,
                "aria-label": swatch,
                "aria-pressed": color !== null && solid === swatch ? "true" : "false",
                "data-tip": swatch
              })
              .disabled(props.disabled)
              .on("click", ColorPickerMessage.ClickedSwatch({ color: swatch }))
          )
        )
      )
  }
})

export const ColorPicker = Component.provide(ColorPickerNoDeps, [PickScreenColor.layer])
