import { Effect, type Scope } from "effect"

const modifiers = new Set(["Shift", "Control", "Alt", "Meta", "CapsLock", "Fn"])

export const watchInputKind = (target: Window): Effect.Effect<void, never, Scope.Scope> =>
  Effect.acquireRelease(
    Effect.sync(() => {
      const root = target.document.documentElement
      const onPointer = () => {
        root.dataset.input = "pointer"
      }
      const onKey = (event: KeyboardEvent) => {
        if (!modifiers.has(event.key)) root.dataset.input = "key"
      }
      target.addEventListener("pointerdown", onPointer, { capture: true })
      target.addEventListener("keydown", onKey, { capture: true })
      return () => {
        target.removeEventListener("pointerdown", onPointer, { capture: true })
        target.removeEventListener("keydown", onKey, { capture: true })
        delete root.dataset.input
      }
    }),
    (stop) => Effect.sync(stop)
  )
