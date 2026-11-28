import { Mount } from "@effect/ui"
import { Effect } from "effect"
import type { Point } from "../domain/model.ts"

type Listener = (at: Point | null) => void

const listeners = new Set<Listener>()
let last: Point | null = null

export const pointerFeed = {
  set(at: Point | null): void {
    last = at
    for (const listener of listeners) listener(at)
  },
  subscribe(listener: Listener): () => void {
    listeners.add(listener)
    listener(last)
    return () => listeners.delete(listener)
  }
}

const format = (value: number): string => String(Math.round(value))

export const ShowCursor = Mount.make(
  "ShowCursor",
  {},
  (node: HTMLElement) =>
    Effect.acquireRelease(
      Effect.sync(() => {
        const x = node.querySelector<HTMLElement>("[data-axis=x]")
        const y = node.querySelector<HTMLElement>("[data-axis=y]")
        return pointerFeed.subscribe((at) => {
          node.dataset["idle"] = at === null ? "true" : "false"
          if (x !== null) x.textContent = at === null ? "–" : format(at.x)
          if (y !== null) y.textContent = at === null ? "–" : format(at.y)
        })
      }),
      (off) => Effect.sync(off)
    ).pipe(Effect.andThen(Effect.never))
)
