import { UiSchema } from "@effect/ui"
import { Html } from "@effect/ui/html"
import { Schema } from "effect"

export const FieldProps = Schema.Struct({
  value: Schema.String,
  placeholder: Schema.String,
  tag: Schema.String,
  unit: Schema.String,
  kind: Schema.Literals(["text", "number", "area"]),
  disabled: Schema.Boolean,
  label: Schema.String,
  step: Schema.Number,
  mono: Schema.Boolean,
  wideTag: Schema.Boolean
})
export type FieldProps = typeof FieldProps.Type

export const FieldMessage = UiSchema.TaggedEnum({
  FocusedInput: {},
  BlurredInput: {},
  UpdatedDraft: { value: Schema.String },
  PressedKey: { key: Schema.String, shift: Schema.Boolean, mod: Schema.Boolean }
})

export const FieldEvents = UiSchema.TaggedEnum({
  Committed: { value: Schema.String }
})

const round = (value: number): string => String(Math.round(value * 100) / 100)

export const fieldDefaults: FieldProps = {
  value: "",
  placeholder: "",
  tag: "",
  unit: "",
  kind: "text",
  disabled: false,
  label: "",
  step: 1,
  mono: false,
  wideTag: false
}

export const Field = Html.component({
  name: "Field",
  props: FieldProps,
  model: Schema.Struct({ draft: Schema.NullOr(Schema.String) }),
  message: FieldMessage,
  events: FieldEvents
}).make({
  init: () => ({ draft: null }),
  update: {
    FocusedInput: ($) => $.model.draft === null ? $.evolve({ draft: $.props.value }) : $.model,
    UpdatedDraft: ($, { value }) => $.evolve({ draft: value }),
    BlurredInput: ($) => {
      const draft = $.model.draft
      if (draft === null || draft === $.props.value) return $.evolve({ draft: null })
      if ($.props.disabled) return $.model
      return $.evolve({ draft: null }).emit(FieldEvents.Committed({ value: draft }))
    },
    PressedKey: ($, { key, shift, mod }) => {
      const draft = $.model.draft ?? $.props.value
      if (key === "Escape") return $.evolve({ draft: $.props.value })
      if ($.props.disabled) return $.model
      if (key === "Enter" && ($.props.kind !== "area" || mod)) {
        if (draft === $.props.value) return $.model
        return $.evolve({ draft }).emit(FieldEvents.Committed({ value: draft }))
      }
      if ($.props.kind === "number" && (key === "ArrowUp" || key === "ArrowDown")) {
        const base = Number.parseFloat(draft)
        if (!Number.isFinite(base)) return $.model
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
    const keys = (payload: { readonly key: string; readonly shift: boolean; readonly ctrl: boolean; readonly meta: boolean }) =>
      payload.key === "Enter" || payload.key === "Escape" ||
        (props.kind === "number" && (payload.key === "ArrowUp" || payload.key === "ArrowDown"))
        ? FieldMessage.PressedKey({ key: payload.key, shift: payload.shift, mod: payload.ctrl || payload.meta })
        : undefined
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
          inputmode: props.kind === "number" ? "decimal" : "text"
        })
        .class(props.mono && "mono")
        .value(shown)
        .attr("readonly", props.disabled ? "" : undefined)
        .on("focus", FieldMessage.FocusedInput())
        .on("blur", FieldMessage.BlurredInput())
        .on("input", ({ value }) => FieldMessage.UpdatedDraft({ value }))
        .on("keydown", keys, { preventDefault: true })
    return h.label
      .class("field", props.kind === "area" && "area", props.disabled && "disabled", props.wideTag && "wide-tag")
      .attr("title", props.label)
      .children(
        props.tag !== "" && h.span.class("field-tag").attr("aria-hidden", "true").children(props.tag),
        input,
        props.unit !== "" && h.span.class("unit").attr("aria-hidden", "true").children(props.unit)
      )
  }
})
