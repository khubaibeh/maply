import { homedir } from "node:os"
import { join } from "node:path"
import { chromium, type Page } from "playwright-core"
import { createServer } from "vite"

const shell = join(
  homedir(),
  ".cache/ms-playwright/chromium_headless_shell-1248/chrome-headless-shell-linux64/chrome-headless-shell"
)

const count = Number(process.env.GATE_COUNT ?? 50_000)

interface Gate {
  readonly name: string
  readonly value: string
  readonly pass: boolean
}

const results: Array<Gate> = []
const gate = (name: string, value: number | string, pass: boolean) => {
  const shown = typeof value === "number" ? `${value.toFixed(1)} ms` : value
  results.push({ name, value: shown, pass })
  console.log(`${pass ? "PASS" : "FAIL"}  ${name}: ${shown}`)
}

const percentile = (values: ReadonlyArray<number>, p: number) => {
  if (values.length === 0) return 0
  const sorted = values.slice().sort((a, b) => a - b)
  return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))]!
}

const call = async <A>(page: Page, script: string): Promise<A> => {
  const text = await page.evaluate(async (source) => {
    try {
      return JSON.stringify({ ok: (await (0, eval)(source)) ?? null })
    } catch (error) {
      return JSON.stringify({ error: error instanceof Error ? `${error.name}: ${error.message}\n${error.stack ?? ""}` : String(error) })
    }
  }, script)
  const result = JSON.parse(text) as { ok?: A; error?: string }
  if (result.error !== undefined) throw new Error(`${script} failed: ${result.error}`)
  return result.ok as A
}

interface Release {
  readonly releaseToShown: number
  readonly exactAfter: number
  readonly plan: string
  readonly lags: Array<number>
  readonly frameGaps: Array<number>
  readonly maxCompose: number
  readonly longTasks: Array<number>
  readonly revision: number
}

const drag = async (page: Page, label: string, at: { x: number; y: number }) => {
  await call(page, "gates.layersReady(20000)")
  await call(page, "gates.resetProbes()")
  const before = await call<number>(page, "gates.revision()")
  await page.mouse.move(at.x, at.y)
  await page.mouse.down()
  for (let i = 1; i <= 60; i++) {
    await page.mouse.move(at.x + i * 4, at.y + i * 2)
    await page.waitForTimeout(16)
  }
  await page.mouse.up()
  const release = await call<Release>(page, "gates.afterRelease(10000)")
  const p95 = percentile(release.lags, 0.95)
  const bigGaps = release.frameGaps.filter((gap) => gap > 50).length
  console.log(`  ${label}: plan ${release.plan}, compose max ${release.maxCompose.toFixed(1)} ms, frames ${release.frameGaps.length}, long tasks ${release.longTasks.length}`)
  gate(`${label} committed`, `revision ${before} to ${release.revision}`, release.revision > before)
  gate(`${label} release shown`, release.releaseToShown, release.releaseToShown >= 0 && release.releaseToShown <= 100)
  gate(`${label} exact after release`, release.exactAfter, release.exactAfter >= 0 && release.exactAfter <= 1000)
  gate(`${label} input lag p95`, p95, p95 <= 34)
  gate(`${label} frame gaps over 50 ms`, String(bigGaps), bigGaps <= 2)
}

const main = async () => {
  const server = await createServer({ server: { port: 0, host: "127.0.0.1" }, logLevel: "error" })
  await server.listen()
  const address = server.httpServer!.address()
  const port = typeof address === "object" && address !== null ? address.port : 5173
  const browser = await chromium.launch({
    executablePath: process.env.GATE_CHROME ?? shell,
    args: ["--enable-unsafe-swiftshader", "--disable-renderer-backgrounding"]
  })
  try {
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 })
    const page = await context.newPage()
    page.on("pageerror", (error) => console.log(`page error: ${error.message}`))
    page.on("console", (message) => {
      if (message.type() === "error") console.log(`console: ${message.text()}`)
    })
    const url = `http://127.0.0.1:${port}/gates.html`
    await page.goto(url)
    await page.waitForFunction("window.gatesReady === true")
    await call(page, "gates.clear()")
    await page.reload()
    await page.waitForFunction("window.gatesReady === true")

    const created = await call<{ id: string; total: number; last: string; longTasks: Array<number> }>(
      page,
      `gates.create(${count}, 7)`
    )
    gate(`${count} create and save`, created.total, created.last === "saved" && created.total <= 1000)
    const moved = await call<{ ms: number; kind: string; records: number; longTasks: Array<number> }>(page, "gates.moveSave()")
    const longest = Math.max(0, ...moved.longTasks)
    gate(`${count} move save`, moved.ms, moved.kind === "saved" && moved.ms <= 600)
    gate("move save longest task", longest, longest <= 50)

    await page.reload()
    await page.waitForFunction("window.gatesReady === true")
    const opened = await call<{ kind: string; openMs: number; firstPaint: number; wait: number; mode: string; marks: Record<string, number> }>(
      page,
      `gates.open(${JSON.stringify(created.id)})`
    )
    console.log(`  open: ${opened.kind}, raster ${opened.mode}, open ${opened.openMs.toFixed(1)} ms, marks ${JSON.stringify(opened.marks)}`)
    gate("load to first exact paint", opened.firstPaint, opened.kind === "opened" && opened.firstPaint > 0 && opened.firstPaint <= 1500)

    await call(page, "gates.zoomTo(0.5, 2000, 2000)")
    const scattered = await call<{ count: number; x: number; y: number } | null>(page, "gates.selectScattered(500, 3)")
    if (scattered === null) gate("scattered drag", "no grab point", false)
    else {
      console.log(`  scattered selection: ${scattered.count}`)
      await drag(page, "scattered drag", scattered)
    }

    await call(page, "gates.zoomTo(0.12, 0, 0)")
    const all = await call<{ x: number; y: number } | null>(page, "gates.selectAll()")
    if (all === null) gate("all drag", "no grab point", false)
    else await drag(page, "all drag", all)
  } finally {
    await browser.close()
    await server.close()
  }
  const failed = results.filter((result) => !result.pass)
  console.log(`${results.length - failed.length}/${results.length} gates pass`)
  process.exitCode = failed.length === 0 ? 0 : 1
}

await main()
