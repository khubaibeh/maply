export type PageEvent = "hidden" | "visible" | "focus" | "freeze" | "resume" | "pagehide" | "pageshow" | "versionchange"

export const watchPage = (send: (event: PageEvent) => void): () => void => {
  if (typeof document === "undefined" || typeof window === "undefined") return () => {}
  const run = (event: PageEvent) => () => send(event)
  const visibility = () => send(document.visibilityState === "hidden" ? "hidden" : "visible")
  const pageshow = (event: PageTransitionEvent) => {
    if (event.persisted) send("pageshow")
  }
  const handlers = [
    ["freeze", run("freeze")],
    ["resume", run("resume")]
  ] as const
  document.addEventListener("visibilitychange", visibility)
  for (const [name, handler] of handlers) document.addEventListener(name, handler)
  const pagehide = run("pagehide")
  const focus = run("focus")
  window.addEventListener("pagehide", pagehide)
  window.addEventListener("pageshow", pageshow)
  window.addEventListener("focus", focus)
  return () => {
    document.removeEventListener("visibilitychange", visibility)
    for (const [name, handler] of handlers) document.removeEventListener(name, handler)
    window.removeEventListener("pagehide", pagehide)
    window.removeEventListener("pageshow", pageshow)
    window.removeEventListener("focus", focus)
  }
}
