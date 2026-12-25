import { Effect, type Scope } from "effect"

export type PageEvent = "hidden" | "visible" | "focus" | "freeze" | "resume" | "pagehide" | "pageshow" | "versionchange"

const listen = (target: EventTarget, type: string, handler: (event: Event) => void) =>
  Effect.acquireRelease(
    Effect.sync(() => target.addEventListener(type, handler)),
    () => Effect.sync(() => target.removeEventListener(type, handler))
  )

export const watchPage = (send: (event: PageEvent) => void): Effect.Effect<void, never, Scope.Scope> =>
  Effect.suspend(() => {
    if (typeof document === "undefined" || typeof window === "undefined") return Effect.void
    return Effect.all([
      listen(document, "visibilitychange", () => send(document.visibilityState === "hidden" ? "hidden" : "visible")),
      listen(document, "freeze", () => send("freeze")),
      listen(document, "resume", () => send("resume")),
      listen(window, "pagehide", () => send("pagehide")),
      listen(window, "pageshow", (event) => {
        if (event instanceof PageTransitionEvent && event.persisted) send("pageshow")
      }),
      listen(window, "focus", () => send("focus"))
    ], { discard: true })
  })
