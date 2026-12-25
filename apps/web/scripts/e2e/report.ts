import { Console, Context, Effect, Layer, Ref } from "effect"

export interface Tally {
  readonly passed: number
  readonly total: number
}

const show = (value: number | string) => typeof value === "number" ? `${value.toFixed(1)} ms` : value

export class Report extends Context.Service<Report, {
  readonly check: (name: string, value: number | string, pass: boolean) => Effect.Effect<void>
  readonly note: (line: string) => Effect.Effect<void>
  readonly tally: Effect.Effect<Tally>
}>()("e2e/Report") {
  static readonly layer = Layer.effect(
    Report,
    Effect.gen(function*() {
      const tally = yield* Ref.make<Tally>({ passed: 0, total: 0 })
      return {
        check: (name, value, pass) =>
          Ref.update(tally, (now) => ({ passed: now.passed + (pass ? 1 : 0), total: now.total + 1 })).pipe(
            Effect.andThen(Console.log(`${pass ? "PASS" : "FAIL"}  ${name}: ${show(value)}`))
          ),
        note: (line) => Console.log(line),
        tally: Ref.get(tally)
      }
    })
  )
}

export const check = (name: string, value: number | string, pass: boolean) => Report.use((report) => report.check(name, value, pass))

export const note = (line: string) => Report.use((report) => report.note(line))
