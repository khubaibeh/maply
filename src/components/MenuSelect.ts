import type { Component } from "@effect/ui"
import type { Html } from "@effect/ui/html"
import type { makeSelect } from "@effect/ui-kit"
import { Icon } from "./Icon.ts"

export const MenuSelect = <M, V extends string>(
  h: Html.H<M>,
  select: Component.Headless.Parts<ReturnType<typeof makeSelect<V>>>,
  options: { readonly label: string; readonly items: ReadonlyArray<{ readonly value: V; readonly label: string }> }
) =>
  h.span.class("select-box").children(
    select.trigger(h.button)
      .class("field select")
      .attrs({ type: "button", "aria-label": options.label })
      .children(select.value(h.span).class("flex-1 min-w-0 overflow-hidden text-ellipsis whitespace-nowrap"), select.icon(h.span).class("inline-flex flex-none text-muted").children(Icon(h, "chevron"))),
    select.positioner(h.div).class("menu-positioner").children(
      select.popup(h.div).class("menu-popup select-menu").children(
        options.items.map(({ value, label }) =>
          select.item({ element: h.div, value }).class("menu-item").children(
            h.span.class("menu-check").attr("aria-hidden", "true").children(select.selected === value && Icon(h, "check")),
            select.itemText(h.div).children(label)
          )
        )
      )
    )
  )
