import { Mount } from "@effect/ui"
import { Context, Effect, Layer } from "effect"
import type { Point } from "../../domain/model.ts"

type Listener = (at: Point | null) => void

class Feed {
  readonly #listeners = new Set<Listener>()
  #last: Point | null = null

  set(at: Point | null): void {
    this.#last = at
    for (const listener of this.#listeners) listener(at)
  }

  subscribe(listener: Listener): () => void {
    this.#listeners.add(listener)
    listener(this.#last)
    return () => {
      this.#listeners.delete(listener)
    }
  }
}

export class PointerFeed extends Context.Service<PointerFeed, Feed>()("mappd/PointerFeed") {
  static readonly layer = Layer.sync(PointerFeed, () => new Feed())
}

const format = (value: number): string => String(Math.round(value))

export const ShowCursor = Mount.make(
  "ShowCursor",
  {},
  (node: HTMLElement) =>
    Effect.acquireRelease(
      Effect.map(PointerFeed, (pointerFeed) => {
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
