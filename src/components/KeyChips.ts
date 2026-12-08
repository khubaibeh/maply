import type { Html } from "@effect/ui/html"
import { kbd } from "../ui/styles.ts"

export const KeyChips = <M>(h: Html.H<M>, keys: ReadonlyArray<string>) =>
  keys.length > 0 &&
  h.span.class("inline-flex items-center gap-[3px] ml-auto pl-4").attr("aria-hidden", "true").children(
    keys.map((key, index) => h.span.key(String(index)).class(kbd()).children(key))
  )
