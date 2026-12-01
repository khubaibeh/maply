import type { Html } from "@effect/ui/html"

export const KeyChips = <M>(h: Html.H<M>, keys: ReadonlyArray<string>) =>
  keys.length > 0 &&
  h.span.class("menu-keys").attr("aria-hidden", "true").children(
    keys.map((key, index) => h.span.key(String(index)).class("kbd").children(key))
  )
