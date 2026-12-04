import { Data, Effect, Fiber, Option, Schema, Scope } from "effect"
import type { CDPSession, Page } from "playwright-core"
import { measure } from "./time.ts"

export interface Point {
  readonly x: number
  readonly y: number
}

export interface Box {
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
}

export interface FilePayload {
  readonly name: string
  readonly mimeType: string
  readonly buffer: Buffer
}

export class DriverError extends Data.TaggedError("DriverError")<{
  readonly message: string
  readonly cause: unknown
}> {}

const reason = (cause: unknown) => cause instanceof Error ? cause.message : String(cause)

export const attempt = <A>(action: string, run: () => Promise<A>): Effect.Effect<A, DriverError> =>
  Effect.tryPromise({ try: run, catch: (cause) => new DriverError({ message: `${action}: ${reason(cause)}`, cause }) })

const decodeAs = <A>(schema: Schema.Decoder<A>, action: string) => (value: unknown): Effect.Effect<A, DriverError> =>
  Schema.decodeUnknownEffect(schema)(value).pipe(
    Effect.mapError((cause) => new DriverError({ message: `${action}: ${cause.message}`, cause }))
  )

const Reply = Schema.Union([Schema.Struct({ error: Schema.String }), Schema.Struct({ ok: Schema.optionalKey(Schema.Unknown) })])

type CdpMethod = Parameters<CDPSession["send"]>[0]
type CdpParams = Parameters<CDPSession["send"]>[1]

export interface Cdp {
  readonly send: (method: CdpMethod, params?: CdpParams) => Effect.Effect<unknown, DriverError>
}

export class Tab {
  readonly #page: Page

  constructor(page: Page) {
    this.#page = page
  }

  readonly use = <A>(action: string, run: (page: Page) => Promise<A>): Effect.Effect<A, DriverError> =>
    attempt(action, () => run(this.#page))

  readonly goto = (url: string) => this.use(`go to ${url}`, (page) => page.goto(url)).pipe(Effect.asVoid)

  readonly reload = this.use("reload", (page) => page.reload()).pipe(Effect.asVoid)

  readonly bringToFront = this.use("bring the tab to front", (page) => page.bringToFront())

  readonly close = this.use("close the tab", (page) => page.close())

  readonly press = (key: string) => this.use(`press ${key}`, (page) => page.keyboard.press(key))

  readonly type = (text: string) => this.use(`type ${text}`, (page) => page.keyboard.type(text))

  readonly keyDown = (key: string) => this.use(`hold ${key}`, (page) => page.keyboard.down(key))

  readonly keyUp = (key: string) => this.use(`let go of ${key}`, (page) => page.keyboard.up(key))

  readonly move = (to: Point, steps = 1) =>
    this.use(`move the mouse to ${to.x}, ${to.y}`, (page) => page.mouse.move(to.x, to.y, { steps }))

  readonly down = this.use("press the mouse", (page) => page.mouse.down())

  readonly up = this.use("let go of the mouse", (page) => page.mouse.up())

  readonly click = (at: Point) => this.use(`click ${at.x}, ${at.y}`, (page) => page.mouse.click(at.x, at.y))

  readonly rightClick = (at: Point) =>
    this.use(`right-click ${at.x}, ${at.y}`, (page) => page.mouse.click(at.x, at.y, { button: "right" }))

  readonly doubleClick = (at: Point) => this.use(`double-click ${at.x}, ${at.y}`, (page) => page.mouse.dblclick(at.x, at.y))

  readonly wheel = (dx: number, dy: number) => this.use(`wheel ${dx}, ${dy}`, (page) => page.mouse.wheel(dx, dy))

  readonly clickOn = (selector: string) => this.use(`click ${selector}`, (page) => page.click(selector))

  readonly fill = (selector: string, value: string) => this.use(`fill ${selector}`, (page) => page.fill(selector, value))

  readonly inputValue = (selector: string) => this.use(`read ${selector}`, (page) => page.inputValue(selector))

  readonly field = (label: string) => this.inputValue(`[aria-label='${label}']`).pipe(Effect.map(Number))

  readonly attribute = (selector: string, name: string) =>
    this.use(`read ${name} of ${selector}`, (page) => page.getAttribute(selector, name))

  readonly textContent = (selector: string) => this.use(`read the text of ${selector}`, (page) => page.textContent(selector))

  readonly findBox = (selector: string): Effect.Effect<Option.Option<Box>, DriverError> =>
    this.use(`measure ${selector}`, (page) => page.locator(selector).boundingBox()).pipe(Effect.map(Option.fromNullishOr))

  readonly box = (selector: string): Effect.Effect<Box, DriverError> =>
    this.findBox(selector).pipe(
      Effect.flatMap(Option.match({
        onNone: () => Effect.fail(new DriverError({ message: `measure ${selector}: no box`, cause: null })),
        onSome: Effect.succeed
      }))
    )

  readonly evaluate = (script: string): Effect.Effect<unknown, DriverError> =>
    this.use(`evaluate ${script}`, (page) => page.evaluate<unknown>(script))

  readonly text = (script: string) => this.evaluate(script).pipe(Effect.map(String))

  readonly number = (script: string) => this.evaluate(script).pipe(Effect.map(Number))

  readonly flag = (script: string) => this.evaluate(script).pipe(Effect.map((value) => value === true))

  readonly decode = <A>(schema: Schema.Decoder<A>, script: string) =>
    this.evaluate(script).pipe(Effect.flatMap(decodeAs(schema, `evaluate ${script}`)))

  readonly call = (script: string): Effect.Effect<unknown, DriverError> =>
    this.use(`call ${script}`, (page) =>
      page.evaluate(async (source) => {
        try {
          return JSON.stringify({ ok: (await (0, eval)(source)) ?? null })
        } catch (error) {
          return JSON.stringify({ error: error instanceof Error ? `${error.name}: ${error.message}\n${error.stack ?? ""}` : String(error) })
        }
      }, script)).pipe(
        Effect.flatMap((text) => attempt(`call ${script}`, async () => JSON.parse(text))),
        Effect.flatMap(decodeAs(Reply, `call ${script}`)),
        Effect.flatMap((reply) =>
          "error" in reply
            ? Effect.fail(new DriverError({ message: `${script} failed: ${reply.error}`, cause: reply.error }))
            : Effect.succeed(reply.ok)
        )
      )

  readonly callAs = <A>(schema: Schema.Decoder<A>, script: string) =>
    this.call(script).pipe(Effect.flatMap(decodeAs(schema, `call ${script}`)))

  readonly waitFor = (check: string, timeout = 10_000) =>
    measure(this.use(`wait for ${check}`, (page) => page.waitForFunction(check, null, { timeout, polling: 10 })))

  readonly after = <A, B, E, R>(
    action: string,
    wait: (page: Page) => Promise<A>,
    trigger: Effect.Effect<B, E, R>
  ): Effect.Effect<A, DriverError | E, R> => {
    const waiting = this.use(action, wait)
    return Effect.gen(function*() {
      const waiter = yield* Effect.forkChild(waiting, { startImmediately: true })
      yield* trigger
      return yield* Fiber.join(waiter)
    })
  }

  readonly chooseFile = <B, E, R>(trigger: Effect.Effect<B, E, R>, file: FilePayload) =>
    this.after("wait for the file chooser", (page) => page.waitForEvent("filechooser"), trigger).pipe(
      Effect.flatMap((chooser) => attempt(`choose ${file.name}`, () => chooser.setFiles(file)))
    )

  readonly download = <B, E, R>(trigger: Effect.Effect<B, E, R>) =>
    this.after("wait for a download", (page) => page.waitForEvent("download"), trigger).pipe(
      Effect.flatMap((download) => attempt("save the download", () => download.path()))
    )

  readonly cdp: Effect.Effect<Cdp, DriverError, Scope.Scope> = Effect.acquireRelease(
    this.use("open a CDP session", (page) => page.context().newCDPSession(page)),
    (session) => attempt("detach the CDP session", () => session.detach()).pipe(Effect.ignore)
  ).pipe(
    Effect.map((session) => ({
      send: (method, params) => attempt(`send ${method}`, () => session.send(method, params))
    }))
  )
}
