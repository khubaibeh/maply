import type { Html } from "@effect/ui/html"
import { Component, Mount } from "@effect/ui"
import { Icon } from "../Icon.ts"
import { PlaceUnder } from "../mounts.ts"
import { menuPopup } from "../../ui/styles.ts"

export const keyOptionId = (list: string, index: number): string => `${list}-${index}`

export const stepOption = (key: string, active: number, count: number): number | null =>
  count === 0 ? null : key === "ArrowDown" ? (active + 1) % count : key === "ArrowUp" ? (active <= 0 ? count : active) - 1 : null

export const comboAttrs = (list: string, open: boolean, active: number): Record<string, string> => ({
  role: "combobox",
  "aria-autocomplete": "list",
  "aria-expanded": open ? "true" : "false",
  "aria-controls": list,
  ...(open && active >= 0 ? { "aria-activedescendant": keyOptionId(list, active) } : {})
})

export const KeyOptionList = <M>(
  h: Html.H<M>,
  options: {
    readonly list: string
    readonly anchor: string
    readonly keys: ReadonlyArray<string>
    readonly active: number
    readonly pick: (key: string) => M
  }
) =>
  h.ul
    .key(options.list)
    .class(menuPopup({ move: "", starting: "", minw: "min-w-40 max-w-[320px]" }), "key-options fixed inset-auto m-0 list-none invisible")
    .attrs({ id: options.list, role: "listbox", "aria-label": "Free keys" })
    .popover("manual", true)
    .onMount(PlaceUnder({ anchor: options.anchor }).pipe(Mount.map(() => Component.noop)))
    .children(
      ...options.keys.map((key, index) =>
        h.li
          .key(key)
          .class("key-option flex items-center gap-2 h-7 px-2 overflow-hidden rounded-md text-text cursor-pointer text-ellipsis whitespace-nowrap hover:bg-hover [&.active]:bg-hover [&_.icon]:flex-none [&_.icon]:size-3.5 [&_.icon]:text-muted", index === options.active && "active")
          .attrs({ id: keyOptionId(options.list, index), role: "option", "aria-selected": index === options.active ? "true" : "false" })
          .on("mousedown", options.pick(key), { preventDefault: true })
          .children(Icon(h, "link"), h.span.children(key))
      )
    )
