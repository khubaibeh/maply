import { UiSchema } from "@effect/ui"
import { Html } from "@effect/ui/html"
import { Schema } from "effect"
import { field } from "../../ui/styles.ts"
import { comboAttrs, KeyOptionList, stepOption } from "./keyOptions.ts"

export const FieldProps = Schema.Struct({
  value: Schema.String,
  placeholder: Schema.String,
  tag: Schema.String,
  unit: Schema.String,
  kind: Schema.Literals(["text", "number", "area"]),
  disabled: Schema.Boolean,
  label: Schema.String,
  step: Schema.Number,
  wideTag: Schema.Boolean,
  maxLength: Schema.Number,
  tip: Schema.String,
  options: Schema.Array(Schema.String),
  listId: Schema.String,
  invalid: Schema.Boolean
})
export type FieldProps = typeof FieldProps.Type

export const FieldMessage = UiSchema.TaggedEnum({
  FocusedInput: {},
  BlurredInput: {},
  UpdatedDraft: { value: Schema.String },
  PressedKey: { key: Schema.String, shift: Schema.Boolean, mod: Schema.Boolean },
  PressedTag: { x: Schema.Number },
  MovedTag: { x: Schema.Number, shift: Schema.Boolean },
  ReleasedTag: {},
  ClickedTag: {},
  PickedOption: { value: Schema.String }
})

export const FieldEvents = UiSchema.TaggedEnum({
  Committed: { value: Schema.String },
  Scrubbed: { value: Schema.String, session: Schema.Number },
  RequestedUndo: {},
  RequestedRedo: {},
  RequestedLeave: {},
  Drafted: { value: Schema.String },
  Picked: { value: Schema.String }
})

const round = (value: number): string => String(Math.round(value * 100) / 100)

export const evalNumber = (raw: string): number | null => {
  const text = raw.replace(/,/g, ".").replace(/\s+/g, "")
  if (text === "") return null
  let at = 0
  const peek = (): string => text[at] ?? ""
  const atom = (): number | null => {
    const c = peek()
    if (c === "-" || c === "+") {
      at++
      const inner = atom()
      return inner === null ? null : c === "-" ? -inner : inner
    }
    if (c === "(") {
      at++
      const inner = sum()
      if (inner === null || peek() !== ")") return null
      at++
      return inner
    }
    const match = /^(\d+\.?\d*|\.\d+)(e[+-]?\d+)?/i.exec(text.slice(at))
    if (match === null) return null
    at += match[0].length
    return Number(match[0])
  }
  const product = (): number | null => {
    let left = atom()
    while (left !== null && (peek() === "*" || peek() === "/")) {
      const op = text[at++]
      const right = atom()
      if (right === null) return null
      left = op === "*" ? left * right : left / right
    }
    return left
  }
  const sum = (): number | null => {
    let left = product()
    while (left !== null && (peek() === "+" || peek() === "-")) {
      const op = text[at++]
      const right = product()
      if (right === null) return null
      left = op === "+" ? left + right : left - right
    }
    return left
  }
  const value = sum()
  return value !== null && at === text.length && Number.isFinite(value) ? value : null
}

export const scrubPixels = 2

export const fieldDefaults: FieldProps = {
  value: "",
  placeholder: "",
  tag: "",
  unit: "",
  kind: "text",
  disabled: false,
  label: "",
  step: 1,
  wideTag: false,
  maxLength: 0,
  tip: "",
  options: [],
  listId: "",
  invalid: false
}

const listOpen = (props: FieldProps, draft: string | null): boolean =>
  props.listId !== "" && props.options.length > 0 && draft !== null && draft !== props.value

const settle = (kind: FieldProps["kind"], draft: string): string | null => {
  if (kind !== "number") return draft
  const value = evalNumber(draft)
  return value === null ? null : round(value)
}

export const Field = Html.component({
  name: "Field",
  props: FieldProps,
  model: Schema.Struct({
    draft: Schema.NullOr(Schema.String),
    scrub: Schema.NullOr(Schema.Struct({ x: Schema.Number, base: Schema.Number, last: Schema.String })),
    scrubs: Schema.Number,
    active: Schema.Number
  }),
  message: FieldMessage,
  events: FieldEvents
}).make({
  init: () => ({ draft: null, scrub: null, scrubs: 0, active: -1 }),
  update: {
    FocusedInput: ($) => $.model.draft === null ? $.evolve({ draft: $.props.value }) : $.model,
    UpdatedDraft: ($, { value }) => {
      const step = $.evolve({ draft: value, active: -1 })
      return $.props.listId === "" ? step : step.emit(FieldEvents.Drafted({ value }))
    },
    PickedOption: ($, { value }) =>
      $.props.disabled ? $.evolve({ draft: null, active: -1 }) : $.evolve({ draft: null, active: -1 }).emit(FieldEvents.Picked({ value })),
    BlurredInput: ($) => {
      const draft = $.model.draft
      if (draft === null || draft === $.props.value) return $.evolve({ draft: null })
      if ($.props.disabled) return $.model
      const value = settle($.props.kind, draft)
      if (value === null || value === $.props.value) return $.evolve({ draft: null })
      return $.evolve({ draft: null }).emit(FieldEvents.Committed({ value }))
    },
    PressedTag: ($, { x }) => {
      if ($.props.kind !== "number" || $.props.disabled) return $.model
      const base = evalNumber($.model.draft ?? $.props.value)
      if (base === null) return $.model
      return $.evolve({ scrub: { x, base, last: round(base) }, scrubs: (n) => n + 1 })
    },
    MovedTag: ($, { x, shift }) => {
      const scrub = $.model.scrub
      if (scrub === null) return $.model
      const steps = Math.trunc((x - scrub.x) / scrubPixels)
      const next = round(scrub.base + steps * $.props.step * (shift ? 10 : 1))
      if (next === scrub.last) return $.model
      return $.evolve({ scrub: { ...scrub, last: next }, draft: next })
        .emit(FieldEvents.Scrubbed({ value: next, session: $.model.scrubs }))
    },
    ReleasedTag: ($) => $.model.scrub === null ? $.model : $.evolve({ scrub: null, draft: null }),
    ClickedTag: ($) => $.model,
    PressedKey: ($, { key, shift, mod }) => {
      const draft = $.model.draft ?? $.props.value
      if (key === "Escape") {
        if (draft !== $.props.value) return $.evolve({ draft: $.props.value })
        return $.evolve({ draft: null }).emit(FieldEvents.RequestedLeave())
      }
      if (mod && (key === "z" || key === "y")) {
        if (draft !== $.props.value) return $.model
        return $.evolve({ draft: null }).emit(key === "y" || shift ? FieldEvents.RequestedRedo() : FieldEvents.RequestedUndo())
      }
      if ($.props.disabled) return $.model
      const listed = listOpen($.props, $.model.draft)
      if (listed && (key === "ArrowDown" || key === "ArrowUp")) {
        const next = stepOption(key, $.model.active, $.props.options.length)
        return next === null ? $.model : $.evolve({ active: next })
      }
      if (listed && key === "Enter" && $.model.active >= 0 && $.model.active < $.props.options.length) {
        return $.evolve({ draft: null, active: -1 }).emit(FieldEvents.Picked({ value: $.props.options[$.model.active]! }))
      }
      if (key === "Enter" && ($.props.kind !== "area" || mod)) {
        if (draft === $.props.value) return $.evolve({ draft: null })
        const value = settle($.props.kind, draft)
        if (value === null || value === $.props.value) return $.evolve({ draft: null })
        return $.evolve({ draft: null }).emit(FieldEvents.Committed({ value }))
      }
      if ($.props.kind === "number" && (key === "ArrowUp" || key === "ArrowDown")) {
        const base = evalNumber(draft)
        if (base === null) return $.model
        const delta = (key === "ArrowUp" ? 1 : -1) * $.props.step * (shift ? 10 : 1)
        const next = round(base + delta)
        return $.evolve({ draft: next }).emit(FieldEvents.Committed({ value: next }))
      }
      return $.model
    }
  },
  view: (h, model) => {
    const props = h.props
    const shown = model.draft ?? props.value
    const clean = model.draft === null || model.draft === props.value
    const listed = listOpen(props, model.draft)
    const keys = (payload: { readonly key: string; readonly shift: boolean; readonly ctrl: boolean; readonly meta: boolean; readonly alt: boolean }) => {
      const mod = payload.ctrl || payload.meta
      const letter = payload.key.toLowerCase()
      if (mod && !payload.alt && clean && (letter === "z" || letter === "y")) {
        return FieldMessage.PressedKey({ key: letter, shift: payload.shift, mod })
      }
      return payload.key === "Enter" || payload.key === "Escape" ||
          ((props.kind === "number" || listed) && (payload.key === "ArrowUp" || payload.key === "ArrowDown"))
        ? FieldMessage.PressedKey({ key: payload.key, shift: payload.shift, mod })
        : undefined
    }
    const input = props.kind === "area"
      ? h.textarea
        .attrs({ "aria-label": props.label, placeholder: props.placeholder, rows: "3", spellcheck: "false" })
        .value(shown)
        .attr("readonly", props.disabled ? "" : undefined)
        .on("focus", FieldMessage.FocusedInput())
        .on("blur", FieldMessage.BlurredInput())
        .on("input", ({ value }) => FieldMessage.UpdatedDraft({ value }))
        .on("keydown", keys, { preventDefault: true })
      : h.input
        .attrs({
          type: "text",
          "aria-label": props.label,
          placeholder: props.placeholder,
          spellcheck: "false",
          autocomplete: "off",
          inputmode: props.kind === "number" ? "decimal" : "text",
          ...(props.listId === "" ? {} : { id: `${props.listId}-input`, ...comboAttrs(props.listId, listed, model.active) }),
          ...(props.maxLength > 0 ? { maxlength: String(props.maxLength) } : {})
        })
        .value(shown)
        .attr("readonly", props.disabled ? "" : undefined)
        .on("focus", FieldMessage.FocusedInput())
        .on("blur", FieldMessage.BlurredInput())
        .on("input", ({ value }) => FieldMessage.UpdatedDraft({ value }))
        .on("keydown", keys, { preventDefault: true })
    const area = props.kind === "area"
    return h.label
      .class(
        field(
          { area },
          {
            color: "[&_input]:[color:inherit] [&_textarea]:[color:inherit]",
            wide: "[&.wide-tag_.field-tag]:min-w-[42px]"
          }
        ),
        area && "area",
        props.disabled && "disabled",
        props.wideTag && "wide-tag",
        props.invalid && "err"
      )
      .attr("data-tip", props.tip === "" ? props.label : props.tip)
      .children(
        props.tag !== "" && (props.kind === "number" && !props.disabled
          ? h.span
            .class("field-tag scrub cursor-ew-resize touch-none [&.scrub:hover]:text-text [.field_&.scrubbing]:text-text", model.scrub !== null && "scrubbing")
            .attr("aria-hidden", "true")
            .on("pointerdown", ({ x, button }) => button === 0 ? FieldMessage.PressedTag({ x }) : undefined, {
              capturePointer: true,
              preventDefault: true
            })
            .on("pointermove", ({ x, shift }) => model.scrub === null ? undefined : FieldMessage.MovedTag({ x, shift }))
            .on("pointerup", FieldMessage.ReleasedTag())
            .on("pointercancel", FieldMessage.ReleasedTag())
            .on("click", FieldMessage.ClickedTag(), { preventDefault: true })
            .children(props.tag)
          : h.span.class("field-tag").attr("aria-hidden", "true").children(props.tag)),
        input,
        props.unit !== "" && h.span.class("unit").attr("aria-hidden", "true").children(props.unit),
        listed &&
          KeyOptionList(h, {
            list: props.listId,
            anchor: `${props.listId}-input`,
            keys: props.options,
            active: model.active,
            pick: (value) => FieldMessage.PickedOption({ value })
          })
      )
  }
})
