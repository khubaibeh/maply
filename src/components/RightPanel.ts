import { Command, Component, UiSchema } from "@effect/ui"
import { Html } from "@effect/ui/html"
import { Effect, Schema } from "effect"
import { EngineInstance } from "../engine/service.ts"
import { DocView, type FieldValue, SelectionView } from "../queries/views.ts"
import { applyAction, EngineAction } from "./actions.ts"
import { focusQuietly } from "../stage/focus.ts"
import { evalNumber, Field, fieldDefaults, type FieldProps } from "./Field.ts"
import { Icon, type IconName } from "./Icon.ts"
import { combo, modKey } from "./keys.ts"
import { kindIcons, kindNames } from "./LeftPanel.ts"

export class RunPanelAction extends Command.Service<RunPanelAction>()("app/RunPanelAction", {
  args: { action: EngineAction },
  mode: "queue"
}) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const core = yield* EngineInstance
    return ({ action }) => Effect.sync(() => applyAction(core, action))
  }))
}

export class FocusStage extends Command.Service<FocusStage>()("app/FocusStage", {}) {
  static readonly layer = this.toLayer(Effect.succeed(() =>
    Effect.sync(() => {
      const stage = document.querySelector<HTMLElement>(".stage")
      if (stage !== null) focusQuietly(stage)
    })
  ))
}

export const swatches = [
  "#000000",
  "#111111",
  "#3d3d3d",
  "#707070",
  "#a3a3a3",
  "#d4d4d4",
  "#f0f0f0",
  "#ffffff",
  "#b3261e",
  "#c2410c",
  "#a16207",
  "#4d7c0f",
  "#0f766e",
  "#1d4ed8",
  "#6d28d9",
  "#be185d"
] as const

const Target = Schema.Literals(["x", "y", "width", "height", "name", "fill", "stroke", "strokeWidth", "text", "fontSize", "canvasWidth", "canvasHeight", "canvasColor"])
type Target = typeof Target.Type

const Alignment = Schema.Literals(["left", "center", "right", "top", "middle", "bottom"])

export const RightPanelMessage = UiSchema.TaggedEnum({
  CommittedField: { target: Target, value: Schema.String },
  ScrubbedField: { target: Target, value: Schema.String, session: Schema.Number },
  RequestedUndoField: {},
  RequestedRedoField: {},
  RequestedLeaveField: {},
  PickedColor: { target: Schema.Literals(["fill", "stroke", "canvasColor"]), value: Schema.String },
  ClickedSwatch: { color: Schema.String, stroke: Schema.Boolean },
  ClickedAlign: { to: Alignment },
  ClickedOrder: { where: Schema.Literals(["front", "back", "forward", "backward"]) },
  ClickedLockSelection: { locked: Schema.Boolean },
  ClickedVisibilitySelection: { visible: Schema.Boolean },
  ClickedDuplicate: {},
  ClickedDelete: {},
  ClickedSelectSame: { by: Schema.Literals(["type", "fill"]) }
})

const run = (action: EngineAction) => RunPanelAction.make({ action })

export const parseColor = (raw: string): string | null => {
  const value = raw.trim().toLowerCase()
  if (value === "none" || value === "transparent") return "none"
  const hex = value.startsWith("#") ? value.slice(1) : value
  if (/^[0-9a-f]{3}$/.test(hex)) return `#${hex[0]}${hex[0]}${hex[1]}${hex[1]}${hex[2]}${hex[2]}`
  if (/^[0-9a-f]{6}$/.test(hex)) return `#${hex}`
  return null
}

const orderButtons = [
  { where: "front", label: "Bring to front", keys: combo(modKey, "]"), icon: "front" },
  { where: "forward", label: "Bring forward", keys: "]", icon: "forward" },
  { where: "backward", label: "Send backward", keys: "[", icon: "backward" },
  { where: "back", label: "Send to back", keys: combo(modKey, "["), icon: "back" }
] as const

const parseNumber = evalNumber

const shown = (value: number): string => String(Math.round(value * 100) / 100)

const fieldText = (field: FieldValue | undefined): string =>
  field === undefined || field.kind === "mixed" ? "" : typeof field.value === "number" ? shown(field.value) : String(field.value)

const fieldColor = (field: FieldValue | undefined): string | null =>
  field !== undefined && field.kind === "same" && typeof field.value === "string" ? field.value : null

const commit = (target: Target, raw: string, coalesce?: string): EngineAction | null => {
  switch (target) {
    case "name": {
      const name = raw.trim()
      return EngineAction.Patch({ ids: null, patch: { name }, label: "Rename" })
    }
    case "text":
      return EngineAction.Patch({ ids: null, patch: { text: raw }, label: "Edit text" })
    case "fill":
    case "stroke":
    case "canvasColor": {
      const color = parseColor(raw)
      if (color === null) return null
      if (target === "canvasColor") {
        return color === "none" ? null : EngineAction.Canvas({ width: null, height: null, color })
      }
      return EngineAction.Patch({ ids: null, patch: { [target]: color }, label: target === "fill" ? "Fill" : "Stroke" })
    }
    default: {
      const value = parseNumber(raw)
      if (value === null) return null
      switch (target) {
        case "x":
          return EngineAction.Place({ x: value, y: null, coalesce: coalesce ?? null })
        case "y":
          return EngineAction.Place({ x: null, y: value, coalesce: coalesce ?? null })
        case "width":
          return value > 0 ? EngineAction.Resize({ width: value, height: null, coalesce: coalesce ?? null }) : null
        case "height":
          return value > 0 ? EngineAction.Resize({ width: null, height: value, coalesce: coalesce ?? null }) : null
        case "strokeWidth":
          return EngineAction.Patch({ ids: null, patch: { strokeWidth: Math.max(0, value) }, label: "Stroke width", ...(coalesce === undefined ? {} : { coalesce }) })
        case "fontSize":
          return EngineAction.Patch({ ids: null, patch: { fontSize: Math.min(999, Math.max(1, value)) }, label: "Font size", ...(coalesce === undefined ? {} : { coalesce }) })
        case "canvasWidth":
          return value > 0 ? EngineAction.Canvas({ width: Math.round(value), height: null, color: null }) : null
        case "canvasHeight":
          return value > 0 ? EngineAction.Canvas({ width: null, height: Math.round(value), color: null }) : null
      }
    }
  }
}

const alignments: ReadonlyArray<{ readonly to: typeof Alignment.Type; readonly icon: IconName; readonly label: string }> = [
  { to: "left", icon: "alignLeft", label: "Align left" },
  { to: "center", icon: "alignCenter", label: "Align centers" },
  { to: "right", icon: "alignRight", label: "Align right" },
  { to: "top", icon: "alignTop", label: "Align top" },
  { to: "middle", icon: "alignMiddle", label: "Align middles" },
  { to: "bottom", icon: "alignBottom", label: "Align bottom" }
]

const RightPanelDef = Html.component({
  name: "RightPanel",
  props: Schema.Struct({ readOnly: Schema.Boolean }),
  model: Schema.Struct({}),
  message: RightPanelMessage,
  queries: {
    doc: { query: DocView, args: () => ({}) },
    selection: { query: SelectionView, args: () => ({}) }
  }
})

export const RightPanelNoDeps = RightPanelDef.make({
  init: () => ({}),
  update: {
    CommittedField: ($, { target, value }) => {
      const action = commit(target, value)
      return action === null || $.props.readOnly ? $.model : $.set($.model).run(run(action))
    },
    RequestedUndoField: ($) => $.props.readOnly ? $.model : $.set($.model).run(run(EngineAction.Undo())),
    RequestedRedoField: ($) => $.props.readOnly ? $.model : $.set($.model).run(run(EngineAction.Redo())),
    RequestedLeaveField: ($) => $.set($.model).run(FocusStage.make({})),
    ScrubbedField: ($, { target, value, session }) => {
      const action = commit(target, value, `scrub-${target}-${session}`)
      return action === null || $.props.readOnly ? $.model : $.set($.model).run(run(action))
    },
    PickedColor: ($, { target, value }) => {
      if ($.props.readOnly) return $.model
      if (target === "canvasColor") return $.set($.model).run(run(EngineAction.Canvas({ width: null, height: null, color: value })))
      return $.set($.model).run(run(EngineAction.Patch({
        ids: null,
        patch: { [target]: value },
        label: target === "fill" ? "Fill" : "Stroke",
        coalesce: `color-${target}`
      })))
    },
    ClickedSwatch: ($, { color, stroke }) => {
      if ($.props.readOnly) return $.model
      const selection = $.queries.selection
      if (selection._tag !== "Success" || selection.value.size === 0) {
        return $.set($.model).run(run(EngineAction.Canvas({ width: null, height: null, color })))
      }
      const fields = selection.value.fields
      const useStroke = stroke && fields["stroke"] !== undefined
      const target = useStroke || fields["fill"] === undefined ? "stroke" : "fill"
      return $.set($.model).run(run(EngineAction.Patch({ ids: null, patch: { [target]: color }, label: target === "fill" ? "Fill" : "Stroke" })))
    },
    ClickedAlign: ($, { to }) => $.props.readOnly ? $.model : $.set($.model).run(run(EngineAction.Align({ to }))),
    ClickedOrder: ($, { where }) => $.props.readOnly ? $.model : $.set($.model).run(run(EngineAction.Reorder({ where }))),
    ClickedLockSelection: ($, { locked }) =>
      $.props.readOnly ? $.model : $.set($.model).run(run(EngineAction.Patch({ ids: null, patch: { locked }, label: locked ? "Lock" : "Unlock" }))),
    ClickedVisibilitySelection: ($, { visible }) =>
      $.props.readOnly ? $.model : $.set($.model).run(run(EngineAction.Patch({ ids: null, patch: { visible }, label: visible ? "Show" : "Hide" }))),
    ClickedDuplicate: ($) => $.props.readOnly ? $.model : $.set($.model).run(run(EngineAction.Duplicate())),
    ClickedDelete: ($) => $.props.readOnly ? $.model : $.set($.model).run(run(EngineAction.Remove())),
    ClickedSelectSame: ($, { by }) => $.set($.model).run(run(EngineAction.SelectSame({ by })))
  },
  view: (h) => {
    const readOnly = h.props.readOnly
    const doc = h.queries.doc
    const selectionResult = h.queries.selection
    const info = doc._tag === "Success" ? doc.value : null
    const selection = selectionResult._tag === "Success" ? selectionResult.value : null
    const field = (key: string, target: Target, props: Partial<FieldProps>) =>
      Field(h, {
        key,
        props: { ...fieldDefaults, ...props },
        onEmit: {
          Committed: ({ value }) => RightPanelMessage.CommittedField({ target, value }),
          Scrubbed: ({ value, session }) => RightPanelMessage.ScrubbedField({ target, value, session }),
          RequestedUndo: () => RightPanelMessage.RequestedUndoField(),
          RequestedRedo: () => RightPanelMessage.RequestedRedoField(),
          RequestedLeave: () => RightPanelMessage.RequestedLeaveField()
        }
      })
    const colorRow = (key: string, target: "fill" | "stroke" | "canvasColor", label: string, value: string | null, mixed: boolean, disabled: boolean) =>
      h.div.class("row-line").children(
        h.label
          .class("color-chip", mixed && "mixed", value === "none" && "none")
          .attrs({ style: value !== null && value !== "none" ? `background:${value}` : "", title: `Pick ${label.toLowerCase()}` })
          .children(
            h.input
              .attrs({ type: "color", "aria-label": `Pick ${label.toLowerCase()}`, tabindex: "-1" })
              .value(value !== null && value !== "none" ? value : "#000000")
              .disabled(disabled)
              .on("input", ({ value }) => RightPanelMessage.PickedColor({ target, value }))
          ),
        field(key, target, {
          value: mixed ? "" : value ?? "",
          placeholder: mixed ? "Mixed" : "#000000",
          label,
          tag: label,
          wideTag: true,
          mono: true,
          disabled
        })
      )
    const swatchGrid = (current: string | null, disabled: boolean) =>
      h.div.class("swatches").attr("role", "group").attr("aria-label", "Swatches").children(
        swatches.map((color) =>
          h.button
            .key(color)
            .class("swatch")
            .attrs({
              type: "button",
              style: `background:${color}`,
              "aria-label": color,
              "aria-pressed": current === color ? "true" : "false",
              title: color
            })
            .disabled(disabled)
            .on("click", ({ shift, alt }) => RightPanelMessage.ClickedSwatch({ color, stroke: shift || alt }))
        )
      )
    if (info === null || selection === null) {
      return h.aside.class("panel panel-right").attr("aria-label", "Properties")
    }
    if (selection.size === 0) {
      const canvas = info.canvas
      return h.aside.class("panel panel-right").attr("aria-label", "Properties").children(
        h.section.class("section").attr("aria-labelledby", "canvas-title").children(
          h.div.class("section-head").children(
            h.h2.class("section-title").attrs({ id: "canvas-title", style: "margin:0;font-size:13px" }).children("Canvas"),
            h.span.class("section-note mono").children(`${shown(canvas.width)} × ${shown(canvas.height)}`)
          ),
          h.div.class("stack").children(
            h.div.class("grid2").children(
              field("cw", "canvasWidth", {
                value: shown(canvas.width),
                tag: "W",
                kind: "number",
                unit: "px",
                label: "Canvas width",
                mono: true,
                disabled: readOnly
              }),
              field("ch", "canvasHeight", {
                value: shown(canvas.height),
                tag: "H",
                kind: "number",
                unit: "px",
                label: "Canvas height",
                mono: true,
                disabled: readOnly
              })
            ),
            colorRow("cc", "canvasColor", "Color", canvas.color, false, readOnly)
          ),
          (info.minWidth > 0 || info.minHeight > 0) &&
            h.p.class("hint-text").children(`Content needs at least ${shown(info.minWidth)} × ${shown(info.minHeight)}.`)
        ),
        h.section.class("section").attr("aria-label", "Canvas swatches").children(
          h.div.class("section-head").children(h.h2.class("section-title").attr("style", "margin:0;font-size:13px").children("Swatches")),
          swatchGrid(canvas.color, readOnly),
          h.p.class("hint-text").children("Sets the canvas color.")
        ),
        h.div.class("empty-panel").children(
          h.strong("Nothing selected"),
          h.span("Click an element on the canvas or in the list to edit it.")
        )
      )
    }
    const fields = selection.fields
    const single = selection.size === 1
    const kind = selection.types.length === 1 ? selection.types[0]! : null
    const locked = fields["locked"]?.kind === "same" && fields["locked"].value === true
    const lockMixed = fields["locked"]?.kind === "mixed"
    const hidden = fields["visible"]?.kind === "same" && fields["visible"].value === false
    const frozen = readOnly || locked || lockMixed
    const box = selection.box
    const name = fieldText(fields["name"])
    const fill = fields["fill"]
    const stroke = fields["stroke"]
    const strokeWidth = fields["strokeWidth"]
    const text = fields["text"]
    const fontSize = fields["fontSize"]
    const primaryKey = selection.primary ?? "none"
    return h.aside.class("panel panel-right").attr("aria-label", "Properties").children(
      h.section.class("section").attr("aria-label", "Selection").children(
        h.div.class("sel-head").children(
          h.span.class("sel-badge").attr("aria-hidden", "true").children(Icon(h, kind === null ? "copy" : kindIcons[kind])),
          h.div.class("sel-meta").children(
            h.strong(single ? (name === "" ? "Unnamed" : name) : `${selection.size.toLocaleString("en")} selected`),
            h.span(
              kind === null
                ? selection.types.map((type) => kindNames[type]).join(", ")
                : single
                ? kindNames[kind]
                : `All ${kindNames[kind].toLowerCase()}s`
            )
          ),
          h.button
            .class("btn icon-only small", locked && "on")
            .attrs({ type: "button", "aria-label": locked ? "Unlock" : "Lock", "aria-pressed": locked ? "true" : "false", "data-tip": locked ? "Unlock" : "Lock", "data-tip-side": "down-end" })
            .disabled(readOnly)
            .on("click", RightPanelMessage.ClickedLockSelection({ locked: !locked }))
            .children(Icon(h, locked ? "lock" : "unlock")),
          h.button
            .class("btn icon-only small", hidden && "on")
            .attrs({ type: "button", "aria-label": hidden ? "Show" : "Hide", "aria-pressed": hidden ? "true" : "false", "data-tip": hidden ? "Show" : "Hide", "data-tip-side": "down-end" })
            .disabled(readOnly)
            .on("click", RightPanelMessage.ClickedVisibilitySelection({ visible: hidden }))
            .children(Icon(h, hidden ? "eyeOff" : "eye"))
        ),
        single &&
          h.div.attr("style", "margin-top:10px").children(
            field(`name-${primaryKey}`, "name", {
              value: name,
              tag: "Name",
              wideTag: true,
              mono: true,
              label: "Element name",
              placeholder: "Unnamed",
              disabled: readOnly
            })
          ),
        h.div.class("row-line").attr("style", "margin-top:8px").children(
          h.button
            .class("btn small outline")
            .attrs({ type: "button", "data-tip": `Duplicate  ${combo(modKey, "D")}` })
            .disabled(readOnly)
            .on("click", RightPanelMessage.ClickedDuplicate())
            .children(Icon(h, "copy"), "Duplicate"),
          h.button
            .class("btn small outline")
            .attrs({ type: "button", "data-tip": "Select all of this type" })
            .disabled(kind === null)
            .on("click", RightPanelMessage.ClickedSelectSame({ by: "type" }))
            .children(Icon(h, "select"), "Same type"),
          h.span.class("grow").attr("style", "flex:1"),
          h.button
            .class("btn small icon-only quiet")
            .attrs({ type: "button", "aria-label": "Delete", "data-tip": "Delete  ⌫", "data-tip-side": "down-end" })
            .disabled(readOnly || locked)
            .on("click", RightPanelMessage.ClickedDelete())
            .children(Icon(h, "trash"))
        )
      ),
      box !== null &&
        h.section.class("section").attr("aria-label", "Layout").children(
          h.div.class("section-head").children(
            h.h2.class("section-title").attr("style", "margin:0;font-size:13px").children("Layout"),
            locked && h.span.class("section-note").children("Locked")
          ),
          h.div.class("grid2").children(
            field(`x`, "x", { value: shown(box.x), tag: "X", kind: "number", label: "X position", mono: true, disabled: frozen }),
            field(`y`, "y", { value: shown(box.y), tag: "Y", kind: "number", label: "Y position", mono: true, disabled: frozen }),
            field(`w`, "width", { value: shown(box.width), tag: "W", kind: "number", label: "Width", mono: true, disabled: frozen }),
            field(`h`, "height", { value: shown(box.height), tag: "H", kind: "number", label: "Height", mono: true, disabled: frozen })
          )
        ),
      h.section.class("section").attr("aria-label", "Align and order").children(
        h.div.class("section-head").children(
          h.h2.class("section-title").attr("style", "margin:0;font-size:13px").children("Align"),
          selection.size === 1 && h.span.class("section-note").children("To the canvas")
        ),
        h.div.class("stack").children(
          h.div.class("seg").attr("role", "group").attr("aria-label", "Align").children(
            alignments.map((entry) =>
              h.button
                .key(entry.to)
                .class("btn")
                .attrs({ type: "button", "aria-label": entry.label, "data-tip": entry.label })
                .disabled(frozen)
                .on("click", RightPanelMessage.ClickedAlign({ to: entry.to }))
                .children(Icon(h, entry.icon))
            )
          ),
          h.div.class("seg").attr("role", "group").attr("aria-label", "Order").children(
            orderButtons.map((entry) =>
              h.button
                .key(entry.where)
                .class("btn")
                .attrs({ type: "button", "aria-label": entry.label, "data-tip": `${entry.label}  ${entry.keys}` })
                .disabled(readOnly)
                .on("click", RightPanelMessage.ClickedOrder({ where: entry.where }))
                .children(Icon(h, entry.icon))
            )
          )
        )
      ),
      (text !== undefined || fontSize !== undefined) &&
        h.section.class("section").attr("aria-label", "Text").children(
          h.div.class("section-head").children(h.h2.class("section-title").attr("style", "margin:0;font-size:13px").children("Text")),
          h.div.class("stack").children(
            text !== undefined &&
              field(`text-${primaryKey}`, "text", {
                value: fieldText(text),
                kind: "area",
                label: "Text content",
                placeholder: text.kind === "mixed" ? "Mixed" : "Text",
                disabled: frozen
              }),
            fontSize !== undefined &&
              field("fs", "fontSize", {
                value: fieldText(fontSize),
                placeholder: "Mixed",
                tag: "Size",
                wideTag: true,
                kind: "number",
                unit: "px",
                label: "Font size",
                mono: true,
                disabled: frozen
              })
          )
        ),
      (fill !== undefined || stroke !== undefined) &&
        h.section.class("section").attr("aria-label", "Appearance").children(
          h.div.class("section-head").children(h.h2.class("section-title").attr("style", "margin:0;font-size:13px").children("Appearance")),
          h.div.class("stack").children(
            fill !== undefined && colorRow("fill", "fill", "Fill", fieldColor(fill), fill.kind === "mixed", frozen),
            stroke !== undefined && colorRow("stroke", "stroke", "Stroke", fieldColor(stroke), stroke.kind === "mixed", frozen),
            strokeWidth !== undefined &&
              field("sw", "strokeWidth", {
                value: fieldText(strokeWidth),
                placeholder: "Mixed",
                tag: "Width",
                wideTag: true,
                kind: "number",
                step: 0.5,
                unit: "px",
                label: "Stroke width",
                mono: true,
                disabled: frozen
              })
          )
        ),
      (fill !== undefined || stroke !== undefined) &&
        h.section.class("section").attr("aria-label", "Swatches").children(
          h.div.class("section-head").children(h.h2.class("section-title").attr("style", "margin:0;font-size:13px").children("Swatches")),
          swatchGrid(fill === undefined ? fieldColor(stroke) : fieldColor(fill), frozen),
          h.p.class("hint-text").children(fill === undefined ? "Click to set the stroke." : "Click for fill. Shift-click for stroke.")
        )
    )
  }
})

export const RightPanel = Component.provide(RightPanelNoDeps, [RunPanelAction.layer, FocusStage.layer])
