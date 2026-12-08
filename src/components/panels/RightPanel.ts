import { Command, Component, UiSchema } from "@effect/ui"
import { Html } from "@effect/ui/html"
import { Effect, Schema } from "effect"
import { cleanName, hasNameError, nameIssues, nameLimit } from "../../domain/names.ts"
import { pointBlock } from "../../engine/points.ts"
import { BindingView, DocView, type FieldValue, KeySuggestions, type PointsInfo, PointsView, SelectionView } from "../../queries/views.ts"
import { EngineAction, EngineActions } from "../engineAction.ts"
import { focusQuietly } from "../../ui/focus.ts"
import { evalNumber, Field, fieldDefaults, type FieldProps } from "./Field.ts"
import { Icon, type IconName } from "../Icon.ts"
import { combo, deleteKey, modKey } from "../../ui/keys.ts"
import { kindIcons, kindNames } from "./kinds.ts"
import { ColorPicker } from "./ColorPicker.ts"
import { swatchClass, swatches } from "./color.ts"
import { badge, btn, btnArrow, btnNotice, btnSegment, emptyIcon, fieldError, hintText, listEmpty, notice, num, seg, suggest, suggestChip, switchKnob } from "../../ui/styles.ts"

export class RunPanelAction extends Command.Service<RunPanelAction>()("app/RunPanelAction", {
  args: { action: EngineAction },
  mode: "queue"
}) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const actions = yield* EngineActions
    return ({ action }) => actions.run(action)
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

const Target = Schema.Literals([
  "x",
  "y",
  "width",
  "height",
  "name",
  "fill",
  "stroke",
  "strokeWidth",
  "text",
  "fontSize",
  "canvasWidth",
  "canvasHeight",
  "canvasColor",
  "pointX",
  "pointY",
  "handleX",
  "handleY",
  "rotation"
])
type Target = typeof Target.Type

const ColorTarget = Schema.Literals(["fill", "stroke", "canvasColor"])
type ColorTarget = typeof ColorTarget.Type

const Alignment = Schema.Literals(["left", "center", "right", "top", "middle", "bottom"])

const PointEditAction = Schema.Literals([
  "corner",
  "smooth",
  "symmetric",
  "retract",
  "pull-in",
  "pull-out",
  "add",
  "curve",
  "straighten",
  "delete",
  "open",
  "join",
  "close",
  "delete-segments"
])
type PointEditAction = typeof PointEditAction.Type

export const RightPanelMessage = UiSchema.TaggedEnum({
  CommittedField: { target: Target, value: Schema.String },
  ScrubbedField: { target: Target, value: Schema.String, session: Schema.Number },
  RequestedUndoField: {},
  RequestedRedoField: {},
  RequestedLeaveField: {},
  PickedColor: { target: ColorTarget, value: Schema.String, session: Schema.Number },
  ClickedColorChip: { target: ColorTarget },
  ClosedPicker: {},
  ClickedSwatch: { color: Schema.String, stroke: Schema.Boolean },
  ClickedAlign: { to: Alignment },
  ClickedOrder: { where: Schema.Literals(["front", "back", "forward", "backward"]) },
  ClickedLockSelection: { locked: Schema.Boolean },
  ClickedVisibilitySelection: { visible: Schema.Boolean },
  ClickedDelete: {},
  ClickedEditPoints: {},
  ClickedDonePoints: {},
  ClickedPointAction: { name: PointEditAction },
  ClickedPointFlag: { flag: Schema.Literals(["boxOn", "independent", "independentBend"]), on: Schema.Boolean },
  ClickedOpenFit: {},
  ClickedApplyFit: {},
  ClickedCancelFit: {},
  ClickedContinue: {},
  ClickedResetRotation: {},
  ClickedBindable: { bindable: Schema.Boolean },
  ClickedShowRow: { index: Schema.Number },
  ClickedAddRow: { id: Schema.String },
  ClickedAddRows: {},
  ClickedSuggestion: { name: Schema.String },
  ClickedReplaceImage: { element: Schema.String },
  ClickedCropImage: { element: Schema.String },
  DraftedField: { target: Schema.String, value: Schema.String },
  PickedField: { target: Schema.String, value: Schema.String },
  ClickedAssignKeys: {}
})

export const RightPanelEvents = UiSchema.TaggedEnum({
  RequestedContinue: {},
  RequestedRow: { index: Schema.Number },
  RequestedAssignKeys: {},
  RequestedReplaceImage: { element: Schema.String },
  RequestedCropImage: { element: Schema.String }
})

const nameErrorText: Record<string, string> = {
  empty: "A name is needed.",
  spaces: "No spaces.",
  duplicate: "Another element has this name.",
  reserved: "Names that start with mappd- are kept for the app."
}

const run = (action: EngineAction) => RunPanelAction.make({ action })

export const parseColor = (raw: string): string | null => {
  const value = raw.trim().toLowerCase()
  if (value === "none" || value === "transparent") return "none"
  const hex = value.startsWith("#") ? value.slice(1) : value
  if (/^[0-9a-f]{3}$/.test(hex)) return `#${hex[0]}${hex[0]}${hex[1]}${hex[1]}${hex[2]}${hex[2]}`
  if (/^[0-9a-f]{6}$/.test(hex)) return `#${hex}`
  if (/^[0-9a-f]{8}$/.test(hex)) return hex.endsWith("ff") ? `#${hex.slice(0, 6)}` : `#${hex}`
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
      const name = cleanName(raw)
      return name === "" ? null : EngineAction.Patch({ ids: null, patch: { name }, label: "Rename" })
    }
    case "text":
      return EngineAction.Patch({ ids: null, patch: { text: raw }, label: "Edit text" })
    case "fill":
    case "stroke":
    case "canvasColor": {
      const color = parseColor(raw)
      if (color === null) return null
      if (target === "canvasColor") return EngineAction.Canvas({ width: null, height: null, color })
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
        case "rotation":
          return EngineAction.Rotate({ by: null, to: value, coalesce: coalesce ?? null })
        case "pointX":
        case "pointY":
        case "handleX":
        case "handleY": {
          const handle = target === "handleX" || target === "handleY"
          const horizontal = target === "pointX" || target === "handleX"
          return EngineAction.PointField({
            kind: handle ? "handle" : "point",
            x: horizontal ? value : null,
            y: horizontal ? null : value,
            scrub: coalesce ?? null
          })
        }
      }
    }
  }
}

const modeButtons: ReadonlyArray<{ readonly name: "corner" | "smooth" | "symmetric"; readonly label: string; readonly tip: string }> = [
  { name: "corner", label: "Corner", tip: "Make corner" },
  { name: "smooth", label: "Smooth", tip: "Make smooth" },
  { name: "symmetric", label: "Symmetric", tip: "Make symmetric" }
]

type PointButton = { readonly name: PointEditAction | "continue" | "delete-fit"; readonly label: string }

const pointGroups: ReadonlyArray<{ readonly title: string; readonly actions: ReadonlyArray<PointButton> }> = [
  {
    title: "Handles",
    actions: [
      { name: "retract", label: "Retract" },
      { name: "pull-in", label: "Pull in" },
      { name: "pull-out", label: "Pull out" }
    ]
  },
  {
    title: "Segment",
    actions: [
      { name: "add", label: "Add point" },
      { name: "curve", label: "Curve" },
      { name: "straighten", label: "Straighten" },
      { name: "delete-segments", label: "Delete segment" }
    ]
  },
  {
    title: "Path",
    actions: [
      { name: "open", label: "Open path" },
      { name: "join", label: "Join" },
      { name: "close", label: "Close path" },
      { name: "continue", label: "Continue path" }
    ]
  },
  {
    title: "Delete",
    actions: [
      { name: "delete", label: "Delete" },
      { name: "delete-fit", label: "Delete and fit…" }
    ]
  }
]

const pointMessage = (name: PointButton["name"]): typeof RightPanelMessage.Type =>
  name === "continue"
    ? RightPanelMessage.ClickedContinue()
    : name === "delete-fit"
    ? RightPanelMessage.ClickedOpenFit()
    : RightPanelMessage.ClickedPointAction({ name })

interface PointToggle {
  readonly flag: "boxOn" | "independent" | "independentBend"
  readonly name: "transform" | "independent" | "independent-bend"
  readonly label: string
  readonly tip: string
}

const pointToggles: ReadonlyArray<PointToggle> = [
  { flag: "boxOn", name: "transform", label: "Transform points", tip: "Show one box around the selected points" },
  { flag: "independent", name: "independent", label: "Independent", tip: "Move one handle on its own  Alt" },
  { flag: "independentBend", name: "independent-bend", label: "Bend one span", tip: "Independent bend: bend only the grabbed segment  Alt" }
]

const pressedOf = (info: PointsInfo, flag: "boxOn" | "independent" | "independentBend"): boolean =>
  flag === "boxOn" ? info.boxOn : flag === "independent" ? info.independent : info.independentBend

const alignments: ReadonlyArray<{ readonly to: typeof Alignment.Type; readonly icon: IconName; readonly label: string }> = [
  { to: "left", icon: "alignLeft", label: "Align left" },
  { to: "center", icon: "alignCenter", label: "Align centers" },
  { to: "right", icon: "alignRight", label: "Align right" },
  { to: "top", icon: "alignTop", label: "Align top" },
  { to: "middle", icon: "alignMiddle", label: "Align middles" },
  { to: "bottom", icon: "alignBottom", label: "Align bottom" }
]

const panelRight = "panel panel-right flex flex-col min-h-0 bg-chrome relative z-1 row-start-2 col-[2/4] justify-self-end w-(--right) mr-1.5 overflow-y-auto overflow-x-hidden [scrollbar-width:none] shadow-[-6px_0_0_var(--chrome)] [&::-webkit-scrollbar]:hidden motion-safe:[transition:transform_var(--dur-drawer)_var(--ease-drawer),visibility_0s_linear_0s] motion-reduce:[transition:opacity_var(--dur-drawer)_var(--ease-drawer),visibility_0s_linear_0s] [.shell.no-right_&]:invisible motion-safe:[.shell.no-right_&]:[transform:translateX(calc(100%_+_6px))] motion-safe:[.shell.no-right_&]:[transition:transform_var(--dur-drawer-out)_var(--ease-drawer),visibility_0s_linear_var(--dur-drawer-out)] motion-reduce:[.shell.no-right_&]:opacity-0 motion-reduce:[.shell.no-right_&]:[transform:none] motion-reduce:[.shell.no-right_&]:[transition:opacity_var(--dur-drawer-out)_var(--ease-drawer),visibility_0s_linear_var(--dur-drawer-out)] key-input:transition-none!"
const sectionBox = "section pt-3 px-3.5 pb-3.5 border-b border-border last:border-b-0"
const ptToggle = "pt-toggle flex items-center justify-between gap-2 min-h-7 p-0 border-0 bg-transparent text-text text-sm text-left aria-disabled:opacity-[0.45] focus-visible:outline-none"
const ptAction = { minw: "min-w-0", px: "px-1.5", border: "border border-border", bg: "bg-raised", nowrap: "whitespace-nowrap", act: "[&:active:not(:hover,:disabled,[aria-disabled=true])]:bg-active" }
const ptCaption = "text-muted text-xs font-medium tracking-[0.05em] uppercase"

const RightPanelDef = Html.component({
  name: "RightPanel",
  props: Schema.Struct({ readOnly: Schema.Boolean }),
  model: Schema.Struct({
    draft: Schema.NullOr(Schema.Struct({ id: Schema.String, value: Schema.String })),
    picker: Schema.NullOr(ColorTarget),
    opens: Schema.Number
  }),
  message: RightPanelMessage,
  events: RightPanelEvents,
  queries: {
    doc: { query: DocView, args: () => ({}) },
    selection: { query: SelectionView, args: () => ({}) },
    points: { query: PointsView, args: () => ({}) },
    binding: { query: BindingView, args: () => ({}) },
    keyOptions: {
      query: KeySuggestions,
      dropPrevious: true,
      args: ({ model }) => model.draft === null ? undefined : { id: model.draft.id, draft: model.draft.value }
    }
  }
})

export const RightPanelNoDeps = RightPanelDef.make({
  init: () => ({ draft: null, picker: null, opens: 0 }),
  update: {
    CommittedField: ($, { target, value }) => {
      const action = commit(target, value)
      const step = target === "name" ? $.evolve({ draft: null }) : $.set($.model)
      return action === null || $.props.readOnly ? step : step.run(run(action))
    },
    RequestedUndoField: ($) => $.props.readOnly ? $.model : $.set($.model).run(run(EngineAction.Undo())),
    RequestedRedoField: ($) => $.props.readOnly ? $.model : $.set($.model).run(run(EngineAction.Redo())),
    RequestedLeaveField: ($) => $.set($.model).run(FocusStage.make({})),
    ScrubbedField: ($, { target, value, session }) => {
      const action = commit(target, value, `scrub-${target}-${session}`)
      return action === null || $.props.readOnly ? $.model : $.set($.model).run(run(action))
    },
    PickedColor: ($, { target, value, session }) => {
      if ($.props.readOnly) return $.model
      if (target === "canvasColor") return $.set($.model).run(run(EngineAction.Canvas({ width: null, height: null, color: value })))
      return $.set($.model).run(run(EngineAction.Patch({
        ids: null,
        patch: { [target]: value },
        label: target === "fill" ? "Fill" : "Stroke",
        ...(session < 0 ? {} : { coalesce: `color-${target}-${$.model.opens}-${session}` })
      })))
    },
    ClickedColorChip: ($, { target }) =>
      $.model.picker === target ? $.evolve({ picker: null }) : $.evolve({ picker: target, opens: (n) => n + 1 }),
    ClosedPicker: ($) => $.model.picker === null ? $.model : $.evolve({ picker: null }),
    ClickedSwatch: ($, { color, stroke }) => {
      if ($.props.readOnly) return $.model
      const selection = $.queries.selection
      if (selection._tag !== "Success" || selection.value.size === 0) return $.model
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
    ClickedDelete: ($) => $.props.readOnly ? $.model : $.set($.model).run(run(EngineAction.Remove())),
    ClickedEditPoints: ($) => $.props.readOnly ? $.model : $.set($.model).run(run(EngineAction.EnterPoints({ id: null }))),
    ClickedDonePoints: ($) => $.set($.model).run(run(EngineAction.ExitPoints())),
    ClickedPointAction: ($, { name }) => $.props.readOnly ? $.model : $.set($.model).run(run(EngineAction.PointEdit({ name }))),
    ClickedPointFlag: ($, { flag, on }) => $.set($.model).run(run(EngineAction.PointFlag({ flag, on }))),
    ClickedOpenFit: ($) => $.props.readOnly ? $.model : $.set($.model).run(run(EngineAction.OpenFit())),
    ClickedApplyFit: ($) => $.props.readOnly ? $.model : $.set($.model).run(run(EngineAction.ApplyFit())),
    ClickedCancelFit: ($) => $.set($.model).run(run(EngineAction.CancelFit())),
    ClickedResetRotation: ($) => $.props.readOnly ? $.model : $.set($.model).run(run(EngineAction.Rotate({ by: null, to: 0, coalesce: null }))),
    ClickedBindable: ($, { bindable }) =>
      $.props.readOnly
        ? $.model
        : $.set($.model).run(run(EngineAction.Patch({ ids: null, patch: { bindable }, label: bindable ? "Bindable" : "Not bindable" }))),
    ClickedContinue: ($) => $.props.readOnly ? $.model : $.set($.model).emit(RightPanelEvents.RequestedContinue()),
    ClickedShowRow: ($, { index }) => $.set($.model).emit(RightPanelEvents.RequestedRow({ index })),
    ClickedAddRow: ($, { id }) => $.props.readOnly ? $.model : $.set($.model).run(run(EngineAction.AddElementRows({ ids: [id] }))),
    DraftedField: ($, { target, value }) => {
      const selection = $.queries.selection
      const id = selection._tag === "Success" && selection.value.size === 1 ? selection.value.primary : null
      return target !== "name" || id === null ? $.model : $.evolve({ draft: { id, value } })
    },
    PickedField: ($, { target, value }) => {
      const draft = $.model.draft
      const step = $.evolve({ draft: null })
      return target !== "name" || draft === null || $.props.readOnly ? step : step.run(run(EngineAction.RenameTo({ id: draft.id, name: value })))
    },
    ClickedAssignKeys: ($) => $.props.readOnly ? $.model : $.set($.model).emit(RightPanelEvents.RequestedAssignKeys()),
    ClickedAddRows: ($) => $.props.readOnly ? $.model : $.set($.model).run(run(EngineAction.AddSelectionRows())),
    ClickedSuggestion: ($, { name }) => {
      const action = commit("name", name)
      return $.props.readOnly || action === null ? $.model : $.evolve({ draft: null }).run(run(action))
    },
    ClickedReplaceImage: ($, { element }) => $.props.readOnly ? $.model : $.set($.model).emit(RightPanelEvents.RequestedReplaceImage({ element })),
    ClickedCropImage: ($, { element }) => $.props.readOnly ? $.model : $.set($.model).emit(RightPanelEvents.RequestedCropImage({ element }))
  },
  view: (h, model) => {
    const readOnly = h.props.readOnly
    const doc = h.queries.doc
    const selectionResult = h.queries.selection
    const info = doc._tag === "Success" ? doc.value : null
    const selection = selectionResult._tag === "Success" ? selectionResult.value : null
    const pointsResult = h.queries.points
    const points = pointsResult._tag === "Success" && pointsResult.value.active ? pointsResult.value : null
    const bindingResult = h.queries.binding
    const binding = bindingResult._tag === "Success" ? bindingResult.value : null
    const keyResult = h.queries.keyOptions
    const keyOptions = model.draft !== null && keyResult._tag === "Success" ? keyResult.value.keys : []
    const field = (key: string, target: Target, props: Partial<FieldProps>) =>
      Field(h, {
        key,
        props: { ...fieldDefaults, ...props },
        onEmit: {
          Committed: ({ value }) => RightPanelMessage.CommittedField({ target, value }),
          Scrubbed: ({ value, session }) => RightPanelMessage.ScrubbedField({ target, value, session }),
          RequestedUndo: () => RightPanelMessage.RequestedUndoField(),
          RequestedRedo: () => RightPanelMessage.RequestedRedoField(),
          RequestedLeave: () => RightPanelMessage.RequestedLeaveField(),
          Drafted: ({ value }) => RightPanelMessage.DraftedField({ target, value }),
          Picked: ({ value }) => RightPanelMessage.PickedField({ target, value })
        }
      })
    const colorRow = (key: string, target: ColorTarget, label: string, value: string | null, mixed: boolean, disabled: boolean, wideTag = true) => {
      const open = model.picker === target && !disabled
      const chip = `chip-${target}`
      return h.div.class("color-row flex items-center gap-1.5 relative [&>.field]:flex-1 [&>.field_input]:pr-[22px] [&.open>.field]:border-(--ff-line) [&.open>.field]:[background:var(--fface)] [&.open>.field]:shadow-[0_0_0_3px_var(--ff-ring)]", open && "open").children(
        h.button
          .class(
            "absolute top-[5px] right-1.5 z-1 flex-none w-4 h-4 p-0 border-0 rounded-[4px] [background:linear-gradient(var(--chip,transparent),var(--chip,transparent)),repeating-conic-gradient(#d4d4d4_0_25%,#ffffff_0_50%)_0_0/8px_8px] shadow-[inset_0_0_0_1px_rgba(127,127,127,0.35)] overflow-hidden cursor-pointer disabled:cursor-default [&.mixed]:[background:repeating-conic-gradient(var(--active)_0_25%,var(--raised)_0_50%)_0_0/8px_8px] [&.none]:[background:linear-gradient(to_top_right,transparent_calc(50%_-_0.75px),var(--bad)_calc(50%_-_0.75px)_calc(50%_+_0.75px),transparent_calc(50%_+_0.75px)),var(--raised)]",
            mixed && "mixed",
            value === "none" && "none"
          )
          .attrs({
            id: chip,
            type: "button",
            style: value !== null && value !== "none" ? `--chip:${value}` : "",
            "aria-label": `Pick ${label.toLowerCase()}`,
            "aria-haspopup": "dialog",
            "aria-expanded": open ? "true" : "false"
          })
          .attr("data-tip", open ? undefined : `Pick ${label.toLowerCase()}`)
          .disabled(disabled)
          .on("click", RightPanelMessage.ClickedColorChip({ target })),
        open &&
          ColorPicker(h, {
            key: `picker-${target}`,
            props: { value: mixed ? null : value, allowNone: target === "canvasColor" || value === "none", disabled, anchor: chip, label },
            onEmit: {
              Picked: ({ value, session }) => RightPanelMessage.PickedColor({ target, value, session }),
              RequestedClose: () => RightPanelMessage.ClosedPicker()
            }
          }),
        field(key, target, {
          value: mixed ? "" : value ?? "",
          placeholder: mixed ? "Mixed" : "#000000",
          label,
          tag: label,
          wideTag,
          disabled
        })
      )
    }
    const swatchGrid = (current: string | null, disabled: boolean, both = false) =>
      h.div.class("grid grid-cols-[repeat(8,1fr)] gap-x-0 gap-y-2.5 justify-items-center pt-1.5 px-0 pb-0.5").attr("role", "group").attr("aria-label", "Swatches").children(
        swatches.map((color) =>
          h.button
            .key(color)
            .class(swatchClass)
            .attrs({
              type: "button",
              style: `background:${color}`,
              "aria-label": color,
              "aria-pressed": current === color ? "true" : "false",
              "data-tip": both ? `${color} · Shift-click for stroke` : color
            })
            .disabled(disabled)
            .on("click", ({ shift, alt }) => RightPanelMessage.ClickedSwatch({ color, stroke: shift || alt }))
        )
      )
    if (info === null || selection === null) {
      return h.aside.class(panelRight).attrs({ id: "properties-panel", "aria-label": "Properties" })
    }
    if (selection.size === 0) {
      const canvas = info.canvas
      return h.aside.class(panelRight).attrs({ id: "properties-panel", "aria-label": "Properties" }).children(
        h.section.class(sectionBox).attr("aria-labelledby", "canvas-title").children(
          h.div.class("flex items-center gap-1.5 min-h-6 mb-2.5").children(
            h.h2.class("flex-1 min-w-0 m-0 overflow-hidden text-base font-semibold text-ellipsis whitespace-nowrap").attrs({ id: "canvas-title" }).children("Canvas")
          ),
          h.div.class("grid gap-1.5 min-w-0").children(
            h.div.class("grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)] gap-1.5").children(
              field("cw", "canvasWidth", {
                value: shown(canvas.width),
                tag: "W",
                kind: "number",
                unit: "px",
                label: "Canvas width",
                disabled: readOnly
              }),
              field("ch", "canvasHeight", {
                value: shown(canvas.height),
                tag: "H",
                kind: "number",
                unit: "px",
                label: "Canvas height",
                disabled: readOnly
              })
            ),
            colorRow("cc", "canvasColor", "Color", canvas.color, false, readOnly)
          ),
          (info.minWidth > 0 || info.minHeight > 0) &&
            h.p.class(hintText()).children(`Content needs at least ${shown(info.minWidth)} × ${shown(info.minHeight)}.`)
        ),
        h.section.class(sectionBox).children(
          h.div.class(listEmpty({ pad: "py-3 px-2" })).children(
            h.span.class(emptyIcon()).attr("aria-hidden", "true").children(Icon(h, "select")),
            h.strong("Nothing selected"),
            h.span("Click an element on the canvas or in the list to edit it.")
          )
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
    const nameMixed = fields["name"]?.kind === "mixed"
    const bindable = fields["bindable"]
    const bindOn = bindable !== undefined && bindable.kind === "same" && bindable.value === true
    const bindMixed = bindable !== undefined && bindable.kind === "mixed"
    const fill = fields["fill"]
    const stroke = fields["stroke"]
    const strokeWidth = fields["strokeWidth"]
    const text = fields["text"]
    const fontSize = fields["fontSize"]
    const primaryKey = selection.primary ?? "none"
    const canEditPoints = single && kind === "path" && points === null
    const actionButton = (key: string, label: string, reason: string | null, message: typeof RightPanelMessage.Type) =>
      h.button
        .key(key)
        .class(btn({ size: "small" }, ptAction))
        .attrs({
          type: "button",
          "aria-disabled": reason === null && !readOnly ? "false" : "true",
          "data-tip": reason ?? label
        })
        .on("click", () => reason === null && !readOnly ? message : undefined)
        .children(label)
    const toggleRow = (entry: PointToggle, info: PointsInfo) => {
      const on = pressedOf(info, entry.flag)
      const reason = info.disabled[entry.name]
      return h.button
        .key(entry.name)
        .class(ptToggle)
        .attrs({
          type: "button",
          "aria-pressed": on ? "true" : "false",
          "aria-disabled": reason === null && !readOnly ? "false" : "true",
          "data-tip": reason ?? entry.tip,
          "data-tip-side": "left"
        })
        .on("click", () => reason === null && !readOnly ? RightPanelMessage.ClickedPointFlag({ flag: entry.flag, on: !on }) : undefined)
        .children(h.span.children(entry.label), h.span.class(switchKnob()).attr("aria-hidden", "true"))
    }
    const pointsSection = (info: PointsInfo) => {
      const anchorAt = info.point ?? (info.box === null ? null : { x: info.box.x, y: info.box.y })
      const handle = info.handle
      const several = info.point === null && info.box !== null
      const empty = info.anchors === 0 && info.segments === 0
      const anchorGrid = anchorAt !== null &&
        h.div.class("grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)] gap-1.5").children(
          field("px", "pointX", {
            value: shown(anchorAt.x),
            tag: "X",
            kind: "number",
            label: several ? "Points box X" : "Point X",
            disabled: readOnly
          }),
          field("py", "pointY", {
            value: shown(anchorAt.y),
            tag: "Y",
            kind: "number",
            label: several ? "Points box Y" : "Point Y",
            disabled: readOnly
          })
        )
      return h.section.class(sectionBox).attr("aria-label", "Points").children(
        h.div.class("flex items-center gap-1.5 min-h-6 mb-2.5").children(
          h.h2.class("flex-1 min-w-0 m-0 overflow-hidden text-base font-semibold text-ellipsis whitespace-nowrap").children("Points"),
          h.span.class("section-note text-muted text-sm").children(info.summary),
          !info.fit.open && h.button
            .class(btn({ size: "small", look: "solid" }))
            .attrs({ type: "button", "data-tip": "Finish editing points  Esc", "data-tip-side": "down-end" })
            .on("click", RightPanelMessage.ClickedDonePoints())
            .children("Done")
        ),
        info.fit.open
          ? h.div.class("grid gap-1.5 min-w-0").children(
            h.div.class("grid gap-1.5 p-[8px_10px] border border-border rounded-lg bg-surface text-sm").attr("role", "group").attr("aria-label", "Approximate curve fit").children(
              h.strong.children("Approximate curve fit"),
              h.span.children(
                info.fit.fallback
                  ? "No fit found, so a plain delete shows."
                  : "The curve refits through the points that stay."
              ),
              info.deleteNote !== null && h.span.children(info.deleteNote),
              h.div.class("flex items-center gap-1.5").children(
                h.button
                  .class(btn({ size: "small", look: "solid" }))
                  .attrs({ type: "button", "data-tip": "Apply  Enter" })
                  .disabled(readOnly)
                  .on("click", RightPanelMessage.ClickedApplyFit())
                  .children("Apply"),
                h.button
                  .class(btn({ size: "small", look: "outline" }))
                  .attrs({ type: "button", "data-tip": "Cancel  Esc" })
                  .on("click", RightPanelMessage.ClickedCancelFit())
                  .children("Cancel")
              )
            )
          )
          : h.div.class("grid gap-1.5 min-w-0").children(
          !empty && anchorGrid,
          handle !== null &&
            h.div.class("grid gap-1").children(
              h.span.class(ptCaption).children(handle.side === "in" ? "In-handle" : "Out-handle"),
              h.div.class("grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)] gap-1.5").children(
                field("hx", "handleX", { value: shown(handle.x), tag: "X", kind: "number", label: "Handle X", disabled: readOnly }),
                field("hy", "handleY", { value: shown(handle.y), tag: "Y", kind: "number", label: "Handle Y", disabled: readOnly })
              )
            ),
          empty && h.p.class(hintText()).children("Click a point or segment. Drag across empty space to pick several."),
          !empty && info.disabled.corner === null &&
            h.div.class("grid gap-1").attr("role", "group").attr("aria-label", "Point type").children(
              h.span.class(ptCaption).children("Point"),
              h.div.class(seg()).children(
                modeButtons.map((entry) =>
                  h.button
                    .key(entry.name)
                    .class(btn({}, { ...btnSegment, px: "px-1" }))
                    .attrs({
                      type: "button",
                      "aria-pressed": info.mode === entry.name ? "true" : "false",
                      "aria-disabled": info.disabled[entry.name] === null && !readOnly ? "false" : "true",
                      "data-tip": info.disabled[entry.name] ?? entry.tip
                    })
                    .on("click", () =>
                      info.disabled[entry.name] === null && !readOnly ? RightPanelMessage.ClickedPointAction({ name: entry.name }) : undefined
                    )
                    .children(entry.label)
                )
              )
            ),
          ...(empty ? [] : pointGroups).map((group) =>
            group.actions.some((entry) => info.disabled[entry.name] === null) &&
            h.div.key(group.title).class("grid gap-1").attr("role", "group").attr("aria-label", group.title).children(
              h.span.class(ptCaption).children(group.title),
              h.div.class("grid grid-cols-[repeat(var(--cols,2),minmax(0,1fr))] gap-1").attr("style", `--cols:${group.actions.length === 3 ? 3 : 2}`).children(
                group.actions.map((entry) =>
                  actionButton(
                    entry.name,
                    entry.name === "open" && info.breaks ? "Break path" : entry.label,
                    info.disabled[entry.name],
                    pointMessage(entry.name)
                  )
                )
              )
            )
          ),
          info.deleteNote !== null && h.p.class(hintText()).children(info.deleteNote),
          h.div.class("grid gap-1").attr("role", "group").attr("aria-label", "Point options").children(
            h.span.class(ptCaption).children("Options"),
            h.div.class("grid").children(pointToggles.map((entry) => toggleRow(entry, info)))
          ),
          empty && anchorGrid
        )
      )
    }
    const textOnly = kind === "text"
    const sizeField = fontSize !== undefined &&
      field("fs", "fontSize", {
        value: fieldText(fontSize),
        placeholder: "Mixed",
        tag: "Size",
        wideTag: !textOnly,
        kind: "number",
        unit: "px",
        label: "Font size",
        disabled: frozen
      })
    const nameErrors = single && !locked && binding !== null && binding.id === selection.primary
      ? binding.issues.flatMap((issue) => nameErrorText[issue] ?? [])
      : []
    const suggestions = nameErrors.length > 0 && binding !== null ? binding.suggestions : []
    const bindKinds = selection.types.some((type) => type === "rect" || type === "circle" || type === "path")
    const allBindable = bindOn && !bindMixed
    const lockButton = h.button
      .class(btn({ size: "small", icon: true }, { last: "last:-mr-1" }), locked && "on")
      .attrs({ type: "button", "aria-label": locked ? "Unlock" : "Lock", "aria-pressed": locked ? "true" : "false", "data-tip": locked ? "Unlock" : "Lock", "data-tip-side": "down-end" })
      .disabled(readOnly)
      .on("click", RightPanelMessage.ClickedLockSelection({ locked: !locked }))
      .children(Icon(h, locked ? "lock" : "unlock"))
    const headSide = !single
      ? h.span.class("section-note text-muted text-sm").children(`${selection.bindable.toLocaleString("en")} bindable`)
      : locked
      ? h.div.class("section-tools flex items-center gap-0.5 ml-auto").children(lockButton)
      : nameErrors.length > 0
      ? h.span.class(badge(), "warn").children(Icon(h, "warn"), "Name")
      : h.div.class("section-tools flex items-center gap-0.5 ml-auto").children(
        lockButton,
        h.button
          .class(btn({ size: "small", icon: true }), hidden && "on")
          .attrs({ type: "button", "aria-label": hidden ? "Show" : "Hide", "aria-pressed": hidden ? "true" : "false", "data-tip": hidden ? "Show" : "Hide", "data-tip-side": "down-end" })
          .disabled(readOnly)
          .on("click", RightPanelMessage.ClickedVisibilitySelection({ visible: hidden }))
          .children(Icon(h, hidden ? "eyeOff" : "eye")),
        h.button
          .class(btn({ size: "small", icon: true, danger: true }, { last: "last:-mr-1" }))
          .attrs({ type: "button", "aria-label": "Delete", "data-tip": `Delete  ${deleteKey}`, "data-tip-side": "down-end" })
          .disabled(readOnly)
          .on("click", RightPanelMessage.ClickedDelete())
          .children(Icon(h, "trash"))
      )
    const nameField = field(single ? `name-${primaryKey}` : `names-${selection.revision}`, "name", {
      value: name,
      tag: "Name",
      wideTag: true,
      label: single ? "Element name" : "Name for the selected elements",
      tip: single ? "" : "Type a base name to rename them base_1, base_2 and so on, in reading order",
      placeholder: nameMixed ? "Mixed" : "Unnamed",
      maxLength: nameLimit,
      disabled: readOnly,
      invalid: nameErrors.length > 0,
      ...(single ? { listId: "name-keys", options: model.draft !== null && model.draft.id === selection.primary ? keyOptions : [] } : {})
    })
    const lockNotice = h.div.class(notice({ box: "inline-flex items-center gap-2 min-h-[34px] p-[5px_5px_5px_10px] border border-border rounded-lg bg-surface text-text-2 text-sm whitespace-normal" }), "lock-notice").children(
      Icon(h, "lock"),
      h.span.class("flex-1").children("Locked. Unlock to edit."),
      h.button.class(btn({ size: "small", look: "outline" }, btnNotice)).attr("type", "button").disabled(readOnly)
        .on("click", RightPanelMessage.ClickedLockSelection({ locked: false })).children("Unlock")
    )
    const bindToggle = bindable !== undefined &&
      h.button
        .class(`${ptToggle} bind-toggle w-full [&>span:first-child]:text-muted`)
        .attrs({
          type: "button",
          role: "checkbox",
          "aria-checked": bindMixed ? "mixed" : bindOn ? "true" : "false",
          "aria-disabled": readOnly ? "true" : "false",
          "data-tip": "Bindable elements take the grid row whose key equals their name",
          "data-tip-side": "left"
        })
        .on("click", () => readOnly ? undefined : RightPanelMessage.ClickedBindable({ bindable: !bindOn }))
        .children(h.span.children("Bindable"), h.span.class(switchKnob()).attr("aria-hidden", "true"))
    const multiBody = [
      h.div.class("flex flex-wrap items-center gap-1.5").children(
        bindKinds &&
          h.button.class(btn({ size: "small", look: "outline" })).attrs({
            type: "button",
            "data-tip": allBindable ? "Stop these elements binding to rows" : "Let these elements bind to rows by name"
          })
            .disabled(readOnly)
            .on("click", RightPanelMessage.ClickedBindable({ bindable: !allBindable }))
            .children(Icon(h, allBindable ? "unlink" : "link"), allBindable ? "Make not bindable" : "Make bindable"),
        bindKinds &&
          h.button.class(btn({ size: "small", look: "outline" })).attrs({
            type: "button",
            "data-tip": selection.rowless > 0 ? `Add ${selection.rowless.toLocaleString("en")} ${selection.rowless === 1 ? "row" : "rows"} named after them` : "No bindable element here lacks a row"
          })
            .disabled(readOnly || selection.rowless === 0)
            .on("click", RightPanelMessage.ClickedAddRows())
            .children(Icon(h, "plus"), "Add as rows")
      ),
      nameField,
      (bindOn || bindMixed) &&
        h.button
          .class(btn({ size: "small", look: "outline" }, { mt: "mt-2", w: "w-full" }), "assign-keys")
          .attrs({ type: "button", "data-tip": "Give the selected shapes free keys from the grid, in reading order" })
          .disabled(readOnly)
          .on("click", RightPanelMessage.ClickedAssignKeys())
          .children(Icon(h, "link"), "Assign keys…")
    ]
    const singleBody = [
      nameField,
      nameErrors.length > 0 &&
        h.p.class(fieldError()).attr("role", "alert").children(`${nameErrors.join(" ")}${suggestions.length > 0 ? " Try one of these:" : ""}`),
      suggestions.length > 0 &&
        h.div.class(suggest()).attrs({ role: "group", "aria-label": "Name suggestions" }).children(
          suggestions.map((suggestion) =>
            h.button.key(suggestion).class(suggestChip()).attrs({ type: "button", "data-tip": `Rename to ${suggestion}` })
              .disabled(readOnly)
              .on("click", RightPanelMessage.ClickedSuggestion({ name: suggestion }))
              .children(suggestion)
          )
        ),
      bindToggle,
      binding !== null && binding.status === "bound" &&
        h.div.class("bind-row flex items-center gap-1.5 min-h-7 text-sm").attrs({ role: "group", "aria-label": "Row" }).children(
          h.span.class("bind-icon inline-grid flex-none place-items-center w-5 h-5 -ml-[3px] rounded-sm text-text-2 outline-none hover:bg-hover hover:text-text focus-visible:bg-hover focus-visible:text-text").attrs({ tabindex: "0", "aria-label": `Bound to row ${binding.row + 1}`, "data-tip": `Bound to row ${binding.row + 1}` })
            .children(Icon(h, "link")),
          h.span.class(num({ box: "flex-1 min-w-0" })).children(`Row ${binding.row + 1}`),
          h.button.class(btn({ size: "small", icon: true }, { last: "last:-mr-1" })).attrs({ type: "button", "aria-label": "Show row in Names", "data-tip": "Show row in Names", "data-tip-side": "down-end" })
            .on("click", RightPanelMessage.ClickedShowRow({ index: binding.row }))
            .children(Icon(h, "grid"))
        ),
      binding !== null && binding.status === "unbound" &&
        h.div.class("bind-row flex items-center gap-1.5 min-h-7 text-sm").children(
          h.button.class(btn({ size: "small" }, { ml: "-ml-2" })).attrs({
            type: "button",
            "data-tip": hasNameError(nameIssues(binding.name)) ? "Fix the name first" : "Add a row with this name"
          })
            .disabled(readOnly || hasNameError(nameIssues(binding.name)))
            .on("click", RightPanelMessage.ClickedAddRow({ id: binding.id }))
            .children(Icon(h, "plus"), "Add as row")
        ),
      kind === "image" && selection.primary !== null &&
        h.div.class("flex items-center gap-1.5 image-actions").children(
          h.button.class(btn({ size: "small", look: "outline" })).attrs({ type: "button", "data-tip": "Pick another image file" })
            .disabled(frozen)
            .on("click", RightPanelMessage.ClickedReplaceImage({ element: selection.primary }))
            .children(Icon(h, "refresh"), "Replace"),
          h.button.class(btn({ size: "small", look: "outline" })).attrs({ type: "button", "data-tip": "Crop the image" })
            .disabled(frozen)
            .on("click", RightPanelMessage.ClickedCropImage({ element: selection.primary }))
            .children(Icon(h, "crop"), "Crop")
        ),
      canEditPoints &&
        h.button
          .class(btn({ size: "small", look: "outline" }, { w: "w-full" }))
          .attrs({
            type: "button",
            "data-tip": pointBlock({ locked, visible: !hidden }) ?? "Edit points  Enter"
          })
          .disabled(frozen || hidden)
          .on("click", RightPanelMessage.ClickedEditPoints())
          .children(Icon(h, "path"), "Edit points")
    ]
    return h.aside.class(panelRight).attrs({ id: "properties-panel", "aria-label": "Properties" }).children(
      h.section.class(sectionBox).attr("aria-label", "Selection").children(
        h.div.class("flex items-center gap-1.5 min-h-6 mb-2.5").children(
          h.span.class("inline-flex flex-none items-center justify-center w-6 h-6 rounded-md bg-hover text-text").attr("aria-hidden", "true").children(Icon(h, single && kind !== null ? kindIcons[kind] : "layers")),
          h.h2.class("flex-1 min-w-0 m-0 overflow-hidden text-base font-semibold text-ellipsis whitespace-nowrap").children(single && kind !== null ? kindNames[kind] : `${selection.size.toLocaleString("en")} elements`),
          headSide
        ),
        h.div.class("grid gap-1.5 min-w-0").children(locked ? [lockNotice] : single ? singleBody : multiBody)
      ),
      (text !== undefined || fontSize !== undefined) &&
        h.section.class(sectionBox).attr("aria-label", "Text").children(
          h.div.class("flex items-center gap-1.5 min-h-6 mb-2.5").children(h.h2.class("flex-1 min-w-0 m-0 overflow-hidden text-base font-semibold text-ellipsis whitespace-nowrap").children("Text")),
          h.div.class("grid gap-1.5 min-w-0").children(
            text !== undefined &&
              field(`text-${primaryKey}`, "text", {
                value: fieldText(text),
                kind: "area",
                label: "Text content",
                placeholder: text.kind === "mixed" ? "Mixed" : "Text",
                disabled: frozen
              }),
            textOnly && fill !== undefined && stroke === undefined
              ? h.div.class("grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)] gap-1.5").children(
                sizeField,
                colorRow("fill", "fill", "Fill", fieldColor(fill), fill.kind === "mixed", frozen, false)
              )
              : sizeField
          )
        ),
      points !== null && pointsSection(points),
      box !== null &&
        h.section.class(sectionBox).attr("aria-label", "Layout").children(
          h.div.class("flex items-center gap-1.5 min-h-6 mb-2.5").children(
            h.h2.class("flex-1 min-w-0 m-0 overflow-hidden text-base font-semibold text-ellipsis whitespace-nowrap").children(points === null ? "Layout" : "Path")
          ),
          h.div.class("grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)] gap-1.5").children(
            field(`x`, "x", { value: shown(box.x), tag: "X", kind: "number", label: "X position", disabled: frozen }),
            field(`y`, "y", { value: shown(box.y), tag: "Y", kind: "number", label: "Y position", disabled: frozen }),
            field(`w`, "width", { value: shown(selection.own?.width ?? box.width), tag: "W", kind: "number", label: "Width", disabled: frozen }),
            field(`h`, "height", { value: shown(selection.own?.height ?? box.height), tag: "H", kind: "number", label: "Height", disabled: frozen })
          ),
          selection.angle !== null && points === null &&
            h.div.class("grid grid-cols-[minmax(0,1fr)_28px] gap-1.5 items-center mt-1.5").children(
              field(`r`, "rotation", { value: shown(selection.angle), tag: "R", unit: "°", kind: "number", label: "Rotation", disabled: frozen }),
              h.button
                .class(btn({ icon: true }))
                .attrs({ type: "button", "aria-label": "Reset rotation", "data-tip": "Reset rotation" })
                .disabled(frozen || selection.angle === 0)
                .on("click", RightPanelMessage.ClickedResetRotation())
                .children(Icon(h, "rotateBack"))
            )
        ),
      h.section.class(sectionBox).attr("aria-label", "Align and order").children(
        h.div.class("flex items-center gap-1.5 min-h-6 mb-2.5").children(
          h.h2.class("flex-1 min-w-0 m-0 overflow-hidden text-base font-semibold text-ellipsis whitespace-nowrap").children("Arrange")
        ),
        h.div.class("grid gap-1.5 min-w-0").children(
          h.div.class("arr flex gap-0.5 p-0.5 rounded-lg bg-hover").attr("role", "group").attr("aria-label", "Align").children(
            alignments.map((entry) =>
              h.button
                .key(entry.to)
                .class(btn({}, btnArrow))
                .attrs({
                  type: "button",
                  "aria-label": single ? `${entry.label} to the canvas` : entry.label,
                  "data-tip": single ? `${entry.label} to the canvas` : entry.label
                })
                .disabled(frozen)
                .on("click", RightPanelMessage.ClickedAlign({ to: entry.to }))
                .children(Icon(h, entry.icon))
            )
          ),
          h.div.class("arr flex gap-0.5 p-0.5 rounded-lg bg-hover").attr("role", "group").attr("aria-label", "Order").children(
            orderButtons.map((entry) =>
              h.button
                .key(entry.where)
                .class(btn({}, btnArrow))
                .attrs({ type: "button", "aria-label": entry.label, "data-tip": `${entry.label}  ${entry.keys}` })
                .disabled(readOnly)
                .on("click", RightPanelMessage.ClickedOrder({ where: entry.where }))
                .children(Icon(h, entry.icon))
            )
          )
        )
      ),
      (fill !== undefined || stroke !== undefined) && !(textOnly && stroke === undefined) &&
        h.section.class(sectionBox).attr("aria-label", "Appearance").children(
          h.div.class("flex items-center gap-1.5 min-h-6 mb-2.5").children(h.h2.class("flex-1 min-w-0 m-0 overflow-hidden text-base font-semibold text-ellipsis whitespace-nowrap").children("Appearance")),
          h.div.class("grid gap-1.5 min-w-0").children(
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
                disabled: frozen
              }),
            swatchGrid(fill === undefined ? fieldColor(stroke) : fieldColor(fill), frozen, fill !== undefined)
          )
        )
    )
  }
})

export const RightPanel = Component.provide(RightPanelNoDeps, [RunPanelAction.layer, FocusStage.layer])
