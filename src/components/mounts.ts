import { Component, Mount } from "@effect/ui"
import { Effect } from "effect"

export const FocusInput = Mount.make(
  "FocusInput",
  {},
  (node: HTMLInputElement) =>
    Effect.sync(() => {
      node.focus({ preventScroll: true })
      node.select()
    }).pipe(Effect.as(Component.noop))
)

export const FocusElement = Mount.make(
  "FocusElement",
  {},
  (node: HTMLElement) =>
    Effect.sync(() => node.focus({ preventScroll: true })).pipe(Effect.as(Component.noop))
)
