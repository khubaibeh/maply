import { homedir } from "node:os"
import { Context, Effect, FileSystem, Layer, Option, Path, Scope } from "effect"
import { type BrowserContext, type BrowserContextOptions, chromium } from "playwright-core"
import { Report } from "./report.ts"
import { attempt, type DriverError, Tab } from "./tab.ts"

export interface Session {
  readonly open: (url: string, label: string) => Effect.Effect<Tab, DriverError, Scope.Scope>
  readonly openLoud: (url: string, label: string) => Effect.Effect<Tab, DriverError, Scope.Scope>
  readonly addInitScript: (script: string) => Effect.Effect<void, DriverError>
}

const findShell = Effect.gen(function*() {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const root = path.join(homedir(), ".cache/ms-playwright")
  if (!(yield* fs.exists(root))) return Option.none<string>()
  const builds = (yield* fs.readDirectory(root))
    .filter((name) => name.startsWith("chromium_headless_shell-"))
    .sort((a, b) => Number(b.split("-")[1]) - Number(a.split("-")[1]))
  for (const build of builds) {
    const shell = path.join(root, build, "chrome-headless-shell-linux64/chrome-headless-shell")
    if (yield* fs.exists(shell)) return Option.some(shell)
  }
  return Option.none<string>()
})

const makeSession = (context: BrowserContext, report: Report["Service"]): Session => {
  const open = (url: string, label: string, echo: "errors" | "errors and console") =>
    Effect.acquireRelease(
      attempt(`open the ${label}`, () => context.newPage()),
      (page) => attempt(`close the ${label}`, () => page.close()).pipe(Effect.ignore)
    ).pipe(
      Effect.tap((page) =>
        Effect.sync(() => {
          page.on("pageerror", (error) => Effect.runFork(report.note(`${label} error: ${error.message}`)))
          if (echo === "errors and console") {
            page.on("console", (message) => {
              if (message.type() === "error") Effect.runFork(report.note(`console: ${message.text()}`))
            })
          }
        })
      ),
      Effect.map((page) => new Tab(page)),
      Effect.tap((tab) => tab.goto(url))
    )
  return {
    open: (url, label) => open(url, label, "errors"),
    openLoud: (url, label) => open(url, label, "errors and console"),
    addInitScript: (script) => attempt("add an init script", () => context.addInitScript(script))
  }
}

export class Browser extends Context.Service<Browser, {
  readonly session: (options: BrowserContextOptions) => Effect.Effect<Session, DriverError, Scope.Scope>
}>()("e2e/Browser") {
  static readonly layer = (chrome: Option.Option<string>) =>
    Layer.effect(
      Browser,
      Effect.gen(function*() {
        const report = yield* Report
        const shell = Option.isSome(chrome) ? chrome : yield* findShell
        const browser = yield* Effect.acquireRelease(
          attempt("launch chromium", () =>
            chromium.launch({
              ...Option.match(shell, { onNone: () => ({}), onSome: (executablePath) => ({ executablePath }) }),
              args: ["--enable-unsafe-swiftshader", "--disable-renderer-backgrounding"]
            })),
          (browser) => Effect.promise(() => browser.close())
        )
        return {
          session: (options) =>
            Effect.acquireRelease(
              attempt("open a browser context", () => browser.newContext(options)),
              (context) => Effect.promise(() => context.close())
            ).pipe(Effect.map((context) => makeSession(context, report)))
        }
      })
    )
}
