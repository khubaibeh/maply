import { Clock, Effect } from "effect"

const visitKey = "mappd:last-visit"
const visitPath = "/api/visit"

const readLastVisit = Effect.try(() => localStorage.getItem(visitKey))

const writeLastVisit = (day: string) => Effect.try(() => localStorage.setItem(visitKey, day))

export const recordVisit = Effect.gen(function*() {
  if (navigator.webdriver) return
  const now = yield* Clock.currentTimeMillis
  const day = new Date(now).toLocaleDateString("en-CA")
  if ((yield* readLastVisit) === day) return
  const response = yield* Effect.tryPromise(() => fetch(visitPath, { method: "POST", keepalive: true }))
  if (!response.ok) return
  yield* writeLastVisit(day)
}).pipe(Effect.ignore)
