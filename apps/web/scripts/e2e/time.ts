import { Duration, Effect } from "effect"

export const pause = (ms: number) => Effect.sleep(Duration.millis(ms))

export const measure = <A, E, R>(effect: Effect.Effect<A, E, R>): Effect.Effect<number, E, R> =>
  Effect.timed(effect).pipe(Effect.map(([duration]) => Duration.toMillis(duration)))
