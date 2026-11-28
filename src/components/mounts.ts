import { Component, Mount } from "@effect/ui"
import { Effect } from "effect"
import { focusQuietly } from "../stage/focus.ts"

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

const menuItems = (node: HTMLElement): Array<HTMLButtonElement> =>
  Array.from(node.querySelectorAll<HTMLButtonElement>(".menu-item")).filter((item) => !item.disabled)

const menuStep = (key: string, index: number, count: number): number | null => {
  if (key === "ArrowDown") return index < 0 ? 0 : (index + 1) % count
  if (key === "ArrowUp") return index < 0 ? count - 1 : (index - 1 + count) % count
  if (key === "Home") return 0
  if (key === "End") return count - 1
  return null
}

export const MenuKeys = Mount.make(
  "MenuKeys",
  {},
  (node: HTMLElement) =>
    Effect.acquireRelease(
      Effect.sync(() => {
        menuItems(node)[0]?.focus({ preventScroll: true })
        const onKey = (event: KeyboardEvent) => {
          const items = menuItems(node)
          if (items.length === 0) return
          const next = menuStep(event.key, items.indexOf(document.activeElement as HTMLButtonElement), items.length)
          if (next === null) return
          event.preventDefault()
          items[next]!.focus({ preventScroll: true })
        }
        node.addEventListener("keydown", onKey)
        return onKey
      }),
      (onKey) =>
        Effect.sync(() => {
          node.removeEventListener("keydown", onKey)
          const active = document.activeElement
          if (active !== null && active !== document.body && !node.contains(active)) return
          const stage = document.querySelector<HTMLElement>(".stage")
          if (stage !== null) focusQuietly(stage)
        })
    ).pipe(Effect.andThen(Effect.never))
)
