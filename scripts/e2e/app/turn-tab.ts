import { Effect, Option } from "effect"
import type { Session } from "../browser.ts"
import { check } from "../report.ts"
import type { Tab } from "../tab.ts"
import { pause } from "../time.ts"
import { clearAll, clickStageCorner, ready, stageOf } from "./ui.ts"

const settle = pause(150)

const readOnly = `${ready} && (document.querySelector('.top-center')?.textContent ?? '').includes('Take over')`

const angleOf = (tab: Tab) =>
  Effect.gen(function*() {
    yield* clickStageCorner(tab)
    yield* tab.press("Control+a")
    yield* settle
    return yield* tab.field("Rotation")
  })

export const turnTabChecks = (session: Session, tab: Tab, url: string) =>
  Effect.gen(function*() {
    yield* tab.bringToFront
    const { at } = yield* stageOf(tab)
    yield* clearAll(tab)
    yield* tab.press("r")
    yield* tab.move(at(300, 200))
    yield* tab.down
    yield* tab.move(at(420, 260), 6)
    yield* tab.up
    yield* settle
    yield* tab.fill("[aria-label='Rotation']", "30")
    yield* tab.press("Enter")
    yield* settle

    const seen = yield* Effect.scoped(Effect.gen(function*() {
      const reader = yield* session.open(url, "turn reader")
      yield* reader.waitFor(readOnly, 30_000)
      const opened = yield* angleOf(reader)

      yield* tab.bringToFront
      yield* tab.fill("[aria-label='Rotation']", "60")
      yield* tab.press("Enter")
      yield* reader.bringToFront
      const followed = yield* reader.waitFor("Number(document.querySelector(\"[aria-label='Rotation']\")?.value) === 60", 5000).pipe(
        Effect.option
      )

      yield* reader.reload
      yield* reader.waitFor(readOnly, 30_000)
      const reloaded = yield* angleOf(reader)
      yield* reader.close
      return { opened, followed, reloaded }
    }))
    yield* check(
      "rotation: a read-only tab follows a turn and keeps it after a reload",
      `opened ${seen.opened}, followed ${Option.match(seen.followed, { onNone: () => "no", onSome: (ms) => `${ms.toFixed(0)} ms` })}, reloaded ${seen.reloaded}`,
      seen.opened === 30 && Option.isSome(seen.followed) && seen.reloaded === 60
    )

    yield* tab.bringToFront
    yield* clickStageCorner(tab)
    yield* tab.press("Control+a")
    yield* tab.press("Delete")
    yield* settle
  })
