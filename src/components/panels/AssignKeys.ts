import { Command, Component, Mount, UiSchema } from "@effect/ui"
import { Html } from "@effect/ui/html"
import { Effect, Schema } from "effect"
import { type KeyPlanInfo, KeyPlanView } from "../../queries/views.ts"
import { EngineAction, EngineActions } from "../engineAction.ts"
import { Icon } from "../Icon.ts"
import { FocusElement } from "../mounts.ts"

export class RunKeysAction extends Command.Service<RunKeysAction>()("app/RunKeysAction", {
  args: { action: EngineAction },
  mode: "queue"
}) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const actions = yield* EngineActions
    return ({ action }) => actions.run(action)
  }))
}

export const KeyOrder = Schema.Literals(["view", "grid"])
export type KeyOrder = typeof KeyOrder.Type

export const AssignMessage = UiSchema.TaggedEnum({
  ChoseOrder: { order: KeyOrder },
  UpdatedStart: { value: Schema.String },
  ClickedApply: {},
  ClickedCancel: {}
})

export const AssignEvents = UiSchema.TaggedEnum({
  Closed: { text: Schema.NullOr(Schema.String) }
})

const run = (action: EngineAction) => RunKeysAction.make({ action })

const startRow = (raw: string): number => {
  const value = Number.parseInt(raw.trim(), 10)
  return Number.isFinite(value) && value >= 1 ? value : 1
}

const count = (n: number, one: string, many: string): string => `${n.toLocaleString("en")} ${n === 1 ? one : many}`

const assignedText = (plan: KeyPlanInfo): string => {
  const parts = [`Assigned ${count(plan.assigned, "key", "keys")}.`]
  if (plan.left > 0) parts.push(`${count(plan.left, "shape got", "shapes got")} no key.`)
  return parts.join(" ")
}

const viewText = (plan: KeyPlanInfo): string => {
  const parts: Array<string> = []
  if (plan.viewSorted) parts.push("sorted")
  if (plan.viewFilter !== "all") parts.push(`${plan.viewFilter} only`)
  if (plan.viewSearch !== "") parts.push(`search “${plan.viewSearch}”`)
  return parts.length === 0 ? "Grid order" : `Names view: ${parts.join(", ")}`
}

const AssignDef = Html.component({
  name: "AssignKeys",
  props: Schema.Struct({ readOnly: Schema.Boolean }),
  model: Schema.Struct({ order: KeyOrder, start: Schema.String }),
  message: AssignMessage,
  events: AssignEvents,
  queries: {
    plan: { query: KeyPlanView, args: () => ({}) }
  }
})

const preview = (order: KeyOrder, start: string) => run(EngineAction.PreviewKeys({ order, start: startRow(start) }))

export const AssignKeysNoDeps = AssignDef.make({
  init: () => ({ order: "view" as const, start: "1" }),
  update: {
    ChoseOrder: ($, { order }) => order === $.model.order ? $.model : $.evolve({ order }).run(preview(order, $.model.start)),
    UpdatedStart: ($, { value }) =>
      startRow(value) === startRow($.model.start) ? $.evolve({ start: value }) : $.evolve({ start: value }).run(preview($.model.order, value)),
    ClickedApply: ($) => {
      const plan = $.queries.plan
      if ($.props.readOnly || plan._tag !== "Success" || plan.value.assigned === 0) return $.model
      return $.evolve({}).run(run(EngineAction.ApplyKeys())).emit(AssignEvents.Closed({ text: assignedText(plan.value) }))
    },
    ClickedCancel: ($) => $.evolve({}).run(run(EngineAction.ClearKeys())).emit(AssignEvents.Closed({ text: null }))
  },
  view: (h, model) => {
    const result = h.queries.plan
    const plan = result._tag === "Success" ? result.value : null
    const ready = plan !== null && plan.active
    const order = (value: KeyOrder, label: string) =>
      h.button
        .key(value)
        .class("btn small")
        .attrs({ type: "button", "aria-pressed": model.order === value ? "true" : "false" })
        .on("click", AssignMessage.ChoseOrder({ order: value }))
        .children(label)
    return h.section
      .class("assign-keys-panel")
      .attrs({ role: "dialog", "aria-labelledby": "assign-title", "aria-describedby": "assign-summary", tabindex: "-1" })
      .onMount(FocusElement().pipe(Mount.map(() => Component.noop)))
      .on("keydown", ({ key }) => key === "Escape" ? AssignMessage.ClickedCancel() : undefined, { preventDefault: true })
      .children(
        h.div.class("assign-head").children(
          h.h2.attr("id", "assign-title").children(Icon(h, "link"), "Assign keys"),
          h.button.class("btn icon-only small").attrs({ type: "button", "aria-label": "Close" }).on("click", AssignMessage.ClickedCancel()).children(
            Icon(h, "close")
          )
        ),
        h.div.class("flex flex-col gap-2.5 p-[4px_14px_14px]").children(
          h.div.class("seg wide").attrs({ role: "group", "aria-label": "Key order" }).children(
            order("view", "Names view order"),
            order("grid", "Grid order")
          ),
          h.label.class("field wide-tag assign-start").children(
            h.span.class("field-tag").attr("aria-hidden", "true").children("From row"),
            h.input
              .attrs({ type: "text", inputmode: "numeric", "aria-label": "Start at row", spellcheck: "false", autocomplete: "off" })
              .value(model.start)
              .on("input", ({ value }) => AssignMessage.UpdatedStart({ value }))
          ),
          h.p.class("assign-summary").attrs({ id: "assign-summary", "aria-live": "polite" }).children(
            plan === null || !ready
              ? "Reading the grid…"
              : plan.shapes === 0
              ? "Select bindable shapes to give them keys."
              : plan.assigned === 0
              ? `${count(plan.shapes, "shape", "shapes")} picked. Keys go from row ${startRow(model.start).toLocaleString("en")} down.`
              : `${count(plan.assigned, "shape gets", "shapes get")} ${plan.first}${plan.assigned > 1 ? ` to ${plan.last}` : ""}.`
          ),
          ready && plan.left > 0 &&
            h.p.class("assign-note").children(
              Icon(h, "warn"),
              h.span.children(
                `${count(plan.left, "shape gets", "shapes get")} no key. ${plan.keys === 0 ? "No keys are left." : `Only ${count(plan.keys, "free key is", "free keys are")} left.`}`
              )
            ),
          ready && plan.skipped > 0 &&
            h.p.class("assign-note").children(
              Icon(h, "warn"),
              h.span.children(`${count(plan.skipped, "element is", "elements are")} not bindable and keep ${plan.skipped === 1 ? "its" : "their"} name.`)
            ),
          ready && model.order === "view" && viewText(plan) !== "Grid order" && h.p.class("assign-hint").children(viewText(plan))
        ),
        h.div.class("flex justify-end gap-1.5 p-[10px_12px] [border-top:1px_solid_var(--border)]").children(
          h.button.class("btn small outline").attrs({ type: "button" }).on("click", AssignMessage.ClickedCancel()).children("Cancel"),
          h.button
            .class("btn small solid")
            .attrs({ type: "button" })
            .disabled(h.props.readOnly || !ready || plan.assigned === 0)
            .on("click", AssignMessage.ClickedApply())
            .children("Assign")
        )
      )
  }
})

export const AssignKeys = Component.provide(AssignKeysNoDeps, [RunKeysAction.layer])
