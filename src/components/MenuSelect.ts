import type { Component } from "@effect/ui"
import type { Html } from "@effect/ui/html"
import type { makeSelect } from "@effect/ui-kit"
import { Icon } from "./Icon.ts"
import { field, menuCheck, menuItem, menuPopup, menuPositioner, selectBox, selectMenuParts, type Parts } from "../ui/styles.ts"

const selectField: Parts = {
  mark: "select",
  px: "pl-2 pr-1.5",
  flex: "flex-1",
  outline: "outline-none",
  align: "text-left",
  cur: "cursor-pointer",
  open: "data-popup-open:border-(--ff-line) data-popup-open:[background:var(--fface)] data-popup-open:shadow-[0_0_0_3px_var(--ff-ring)]",
  dis: "disabled:text-faint disabled:cursor-default",
}

export const MenuSelect = <M, V extends string>(
  h: Html.H<M>,
  select: Component.Headless.Parts<ReturnType<typeof makeSelect<V>>>,
  options: { readonly label: string; readonly items: ReadonlyArray<{ readonly value: V; readonly label: string }> }
) =>
  h.span.class(selectBox()).children(
    select.trigger(h.button)
      .class(field({}, selectField))
      .attrs({ type: "button", "aria-label": options.label })
      .children(select.value(h.span).class("flex-1 min-w-0 overflow-hidden text-ellipsis whitespace-nowrap"), select.icon(h.span).class("inline-flex flex-none text-muted").children(Icon(h, "chevron"))),
    select.positioner(h.div).class(menuPositioner()).children(
      select.popup(h.div).class(menuPopup({ ...selectMenuParts, mark: "select-menu" })).children(
        options.items.map(({ value, label }) =>
          select.item({ element: h.div, value }).class(menuItem()).children(
            h.span.class(menuCheck()).attr("aria-hidden", "true").children(select.selected === value && Icon(h, "check")),
            select.itemText(h.div).children(label)
          )
        )
      )
    )
  )
