import { existsSync, readdirSync, readFileSync } from "node:fs"
import { homedir } from "node:os"
import { join } from "node:path"
import { type Browser, type BrowserContext, chromium, type Page } from "playwright-core"
import { createServer } from "vite"

const findShell = (): string | undefined => {
  const root = join(homedir(), ".cache/ms-playwright")
  if (!existsSync(root)) return undefined
  const builds = readdirSync(root)
    .filter((name) => name.startsWith("chromium_headless_shell-"))
    .sort((a, b) => Number(b.split("-")[1]) - Number(a.split("-")[1]))
  for (const build of builds) {
    const path = join(root, build, "chrome-headless-shell-linux64/chrome-headless-shell")
    if (existsSync(path)) return path
  }
  return undefined
}

const shell = process.env.GATE_CHROME ?? findShell()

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

interface TurnZone {
  readonly x: number
  readonly y: number
  readonly cx: number
  readonly cy: number
}

interface TurnFrame {
  readonly moving: boolean
  readonly shown: string
  readonly outline: boolean
  readonly turned: boolean
}

const turnDrag = async (page: Page, label: string, zone: TurnZone, commits = true) => {
  await call(page, "gates.layersReady(20000)")
  await call(page, "gates.resetProbes()")
  const before = await call<number>(page, "gates.revision()")
  await call(page, `(() => {
    const s = gates.stage()
    window.turnFrames = []
    const compose = s.compose.bind(s)
    s.compose = () => {
      compose()
      const box = document.querySelector(".ov-gesture")
      const turned = /rotate\\(/.test(box?.parentElement?.getAttribute("transform") ?? "")
      const preview = s.transformPreview()
      turnFrames.push({ moving: preview !== null, turned: preview !== null && !preview.moves, shown: s.stats.shown, outline: box !== null && box.getAttribute("visibility") === "visible" && turned })
    }
  })()`)
  const r = Math.hypot(zone.x - zone.cx, zone.y - zone.cy)
  const start = Math.atan2(zone.y - zone.cy, zone.x - zone.cx)
  await page.mouse.move(zone.x, zone.y)
  await page.mouse.down()
  for (let i = 1; i <= 60; i++) {
    const a = start + (i * 0.6 * Math.PI) / 180
    await page.mouse.move(zone.cx + r * Math.cos(a), zone.cy + r * Math.sin(a))
    await page.waitForTimeout(16)
  }
  await page.mouse.up()
  const release = await call<Release>(page, "gates.afterRelease(10000)")
  const frames = await call<Array<TurnFrame>>(page, "turnFrames")
  await call(page, "gates.stage().compose = Object.getPrototypeOf(gates.stage()).compose.bind(gates.stage())")
  const p95 = percentile(release.lags, 0.95)
  console.log(`  ${label}: plan ${release.plan}, compose max ${release.maxCompose.toFixed(1)} ms, frames ${release.frameGaps.length}, long tasks ${release.longTasks.length}`)
  gate(`${label} ${commits ? "committed" : "refused"}`, `revision ${before} to ${release.revision}`, commits ? release.revision > before : release.revision === before)
  gate(`${label} release shown`, release.releaseToShown, release.releaseToShown >= 0 && release.releaseToShown <= 100)
  gate(`${label} exact after release`, release.exactAfter, release.exactAfter >= 0 && release.exactAfter <= 1000)
  gate(`${label} input lag p95`, p95, p95 <= 34)
  return frames.filter((frame) => frame.moving)
}

const marqueeDrag = async (page: Page, label: string, from: { x: number; y: number }, to: { x: number; y: number }) => {
  await call(page, "gates.clearSelection()")
  await page.waitForTimeout(200)
  await call(page, "gates.resetProbes()")
  await page.mouse.move(from.x, from.y)
  await page.mouse.down()
  for (let i = 1; i <= 40; i++) {
    await page.mouse.move(from.x + (to.x - from.x) * i / 40, from.y + (to.y - from.y) * i / 40)
    await page.waitForTimeout(16)
  }
  await page.mouse.up()
  const release = await call<Release>(page, "gates.afterRelease(10000)")
  await page.waitForTimeout(300)
  const selected = await call<number>(page, "gates.selected()")
  const p95 = percentile(release.lags, 0.95)
  console.log(`  ${label}: ${selected} selected, compose max ${release.maxCompose.toFixed(1)} ms, long tasks ${release.longTasks.length}`)
  gate(`${label} input lag p95`, p95, p95 <= 34 && selected > 0)
}

const waitFor = async (page: Page, check: string, timeout = 10_000): Promise<number> => {
  const start = performance.now()
  await page.waitForFunction(check, null, { timeout, polling: 10 })
  return performance.now() - start
}

interface Audit {
  readonly unnamed: Array<string>
  readonly duplicates: Array<string>
  readonly svgs: number
  readonly landmarks: Array<string>
  readonly controls: number
}

const countsText = "document.querySelector('.bottom .counts')?.textContent ?? ''"

const counts = async (page: Page): Promise<{ total: number; selected: number }> => {
  const text = String(await page.evaluate(countsText)).replace(/,/g, "")
  const total = Number(/^(\d+)/.exec(text)?.[1] ?? -1)
  const selected = Number(/(\d+) selected/.exec(text)?.[1] ?? 0)
  return { total, selected }
}

const field = async (page: Page, label: string): Promise<number> =>
  Number(await page.inputValue(`[aria-label='${label}']`))

const cursorAt = async (page: Page): Promise<{ x: number; y: number }> => {
  const x = await page.textContent(".bottom .cursor [data-axis=x]")
  const y = await page.textContent(".bottom .cursor [data-axis=y]")
  return { x: Number(x), y: Number(y) }
}

const pressedTool = async (page: Page, label: string): Promise<boolean> =>
  (await page.getAttribute(`[aria-label='${label}']`, "aria-pressed")) === "true"

type At = (x: number, y: number) => { x: number; y: number }
type DragTo = (from: { x: number; y: number }, to: { x: number; y: number }, steps?: number) => Promise<void>

const pointsNote = (page: Page): Promise<string> =>
  page.evaluate("document.querySelector(\"[aria-label='Points'] .section-note\")?.textContent ?? ''") as Promise<string>

const curveGates = async (page: Page, at: At, dragTo: DragTo, settle: () => Promise<void>) => {
  const start = await counts(page)
  await page.keyboard.press("p")
  await page.mouse.click(at(300, 420).x, at(300, 420).y)
  await dragTo(at(400, 420), at(400, 480))
  await page.mouse.click(at(500, 420).x, at(500, 420).y)
  await page.keyboard.press("Enter")
  await settle()
  const drawn = await counts(page)
  const height = drawn.selected === 1 ? await field(page, "Height") : 0
  const width = drawn.selected === 1 ? await field(page, "Width") : 0
  gate(
    "pen drag makes a curve through knots on one line",
    `${drawn.total - start.total} new, H ${height}`,
    drawn.total === start.total + 1 && drawn.selected === 1 && height > 1 && (await pressedTool(page, "Path (P)"))
  )

  await page.keyboard.press("v")
  await settle()
  await page.keyboard.press("Enter")
  await settle()
  await page.mouse.click(at(500, 420).x, at(500, 420).y)
  await settle()
  const picked = await pointsNote(page)
  const pointX = await field(page, "Point X").catch(() => NaN)
  await dragTo(at(500, 420), at(540, 420))
  await settle()
  const movedX = await field(page, "Point X").catch(() => NaN)
  const movedW = await field(page, "Width")
  await page.keyboard.press("Control+z")
  await settle()
  const undoneW = await field(page, "Width")
  gate(
    "point mode drags an anchor and one undo puts it back",
    `${picked}, X ${pointX} to ${movedX}, W ${width} to ${movedW} to ${undoneW}`,
    picked.startsWith("1 point") && movedX > pointX && movedW > width && undoneW === width
  )

  await page.mouse.click(at(500, 420).x, at(500, 420).y)
  await settle()
  await page.getByRole("button", { name: "Continue path" }).click()
  await settle()
  const penOn = await pressedTool(page, "Path (P)")
  await page.mouse.click(at(560, 380).x, at(560, 380).y)
  await page.keyboard.press("Enter")
  await settle()
  const continued = await counts(page)
  const grownW = continued.selected === 1 ? await field(page, "Width") : 0
  gate(
    "Continue path adds to the same path",
    `pen ${penOn}, ${continued.total - start.total} new, W ${width} to ${grownW}`,
    penOn && continued.total === start.total + 1 && continued.selected === 1 && grownW > width
  )

  await page.keyboard.press("v")
  await settle()
  await page.keyboard.press("Enter")
  await settle()
  const inPoints = (await pointsNote(page)) !== ""
  await page.keyboard.press("Escape")
  await settle()
  const leftPoints = (await pointsNote(page)) === ""
  await page.keyboard.press("Delete")
  await settle()
  const cleared = await counts(page)
  gate("Escape leaves point mode", `entered ${inPoints}, left ${leftPoints}`, inPoints && leftPoints && cleared.total === start.total)
}

const chipText = (page: Page): Promise<string> =>
  page.evaluate("document.querySelector('.stage-points-label')?.textContent ?? ''") as Promise<string>

const pointKeyGates = async (page: Page, at: At, dragTo: DragTo, settle: () => Promise<void>) => {
  const start = await counts(page)
  await page.keyboard.press("p")
  await page.mouse.click(at(300, 420).x, at(300, 420).y)
  await dragTo(at(400, 420), at(400, 480))
  await page.mouse.click(at(500, 420).x, at(500, 420).y)
  await page.mouse.click(at(600, 420).x, at(600, 420).y)
  await page.keyboard.press("Enter")
  await settle()
  await page.keyboard.press("p")
  await settle()
  const handles = String(await page.evaluate(
    "Array.from(document.querySelectorAll('.ov-handle')).filter((n) => n.getAttribute('visibility') === 'visible').length"
  ))
  gate("pen hides the resize handles of the selected path", `${handles} visible`, handles === "0")
  await page.keyboard.press("Escape")
  await settle()
  await page.keyboard.press("Enter")
  await settle()

  const left = await field(page, "X position")
  await page.mouse.click(at(300, 420).x, at(300, 420).y)
  await settle()
  await page.mouse.move(at(400, 420).x, at(400, 420).y)
  await page.mouse.down()
  await page.mouse.move(at(400, 440).x, at(400, 440).y, { steps: 6 })
  await page.mouse.up()
  await page.keyboard.press("ArrowRight")
  await settle()
  const afterArrow = { left: await field(page, "X position"), note: await pointsNote(page), total: (await counts(page)).total }
  await page.mouse.move(at(400, 440).x, at(400, 440).y)
  await page.mouse.down()
  await page.mouse.move(at(400, 460).x, at(400, 460).y, { steps: 6 })
  await page.mouse.up()
  await page.keyboard.press("Delete")
  await settle()
  const afterDelete = { note: await pointsNote(page), total: (await counts(page)).total }
  gate(
    "keys right after a point drag stay point commands",
    `X ${left} to ${afterArrow.left}, "${afterArrow.note}", then "${afterDelete.note}", ${afterDelete.total - start.total} new`,
    afterArrow.left === left && afterArrow.note.startsWith("1 point") && afterArrow.total === start.total + 1 &&
      afterDelete.note !== "" && afterDelete.total === start.total + 1
  )

  await page.mouse.click(at(500, 420).x, at(500, 420).y)
  await settle()
  await page.keyboard.press("Shift+Delete")
  await settle()
  const fitChip = await chipText(page)
  const fitState = String(await page.evaluate(`JSON.stringify({
    apply: document.querySelector('.stage-points-fit button.stage-points-done')?.textContent ?? '',
    done: document.querySelector('.stage-points > .stage-points-done')?.hidden === true,
    ghost: (document.querySelector('.ov-pt-ghost')?.getAttribute('d') ?? '').length > 0,
    field: document.querySelector("[aria-label='Point X']") !== null,
    panel: Array.from(document.querySelectorAll("[aria-label='Points'] button")).map((node) => node.textContent ?? '')
  })`))
  const fit = JSON.parse(fitState) as { apply: string; done: boolean; ghost: boolean; field: boolean; panel: Array<string> }
  await page.keyboard.press("Escape")
  await settle()
  const afterFit = await chipText(page)
  gate(
    "fit preview reads as its own state",
    `"${fitChip}", ${fitState}, then "${afterFit}"`,
    fitChip.includes("Enter to apply") && fit.apply === "Apply" && fit.done && fit.ghost && !fit.field &&
      fit.panel.join(",") === "Apply,Cancel" && afterFit.startsWith("Editing points")
  )

  await page.keyboard.press("Tab")
  await settle()
  const ring = String(await page.evaluate("document.querySelectorAll('.ov-pt-rings > *').length"))
  const handleX = await field(page, "Handle X").catch(() => NaN)
  await page.keyboard.press("ArrowRight")
  await settle()
  const handleMoved = await field(page, "Handle X").catch(() => NaN)
  gate(
    "a focused handle shows a ring and takes the arrows",
    `${ring} ring parts, handle X ${handleX} to ${handleMoved}`,
    Number(ring) > 0 && Number.isFinite(handleX) && handleMoved === handleX + 1
  )

  await page.mouse.click(at(640, 640).x, at(640, 640).y)
  await settle()
  await page.mouse.click(at(500, 420).x, at(500, 420).y)
  await settle()
  const width = await field(page, "Width")
  const leftNow = await field(page, "X position")
  await page.locator("[aria-label='Point type'] button", { hasText: /^Corner$/ }).click()
  await settle()
  await page.keyboard.press("ArrowRight")
  await settle()
  const nudged = { left: await field(page, "X position"), width: await field(page, "Width") }
  await page.keyboard.press("Delete")
  await settle()
  const deleted = { note: await pointsNote(page), total: (await counts(page)).total }
  const bend = page.locator("[aria-label='Point options'] button", { hasText: /^Bend one span$/ })
  await bend.click()
  await bend.click()
  await page.keyboard.press("Control+a")
  await settle()
  const all = await pointsNote(page)
  gate(
    "keys from a Points panel button stay point commands",
    `X ${leftNow} to ${nudged.left}, W ${width} to ${nudged.width}, "${deleted.note}", ${deleted.total - start.total} new, "${all}"`,
    nudged.left === leftNow && nudged.width === width && deleted.note !== "" && deleted.total === start.total + 1 &&
      all.startsWith("2 points")
  )

  await page.mouse.click(at(640, 640).x, at(640, 640).y)
  await settle()
  const cleared = await pointsNote(page)
  await page.mouse.click(at(640, 640).x, at(640, 640).y)
  await settle()
  const exited = await pointsNote(page)
  gate("empty clicks clear the points, then leave point mode", `"${cleared}", then "${exited}"`, cleared.startsWith("No points") && exited === "")

  await page.locator(".row-main").first().click()
  await settle()
  const rowLeft = await field(page, "X position")
  await page.locator("button", { hasText: /^Edit points$/ }).click()
  await settle()
  const claimed = String(await page.evaluate("document.activeElement?.className ?? ''"))
  await page.keyboard.press("ArrowLeft")
  await settle()
  const afterLeft = { left: await field(page, "X position"), note: await pointsNote(page) }
  await page.locator(".row-main").first().focus()
  await page.keyboard.press("Control+a")
  await page.keyboard.press("Delete")
  await settle()
  const rowDelete = { note: await pointsNote(page), total: (await counts(page)).total }
  gate(
    "keys after Edit points and from a list row stay point commands",
    `focus "${claimed}", X ${rowLeft} to ${afterLeft.left}, "${afterLeft.note}", then ${rowDelete.total - start.total} new`,
    claimed.split(" ").includes("stage") && afterLeft.left === rowLeft && afterLeft.note !== "" &&
      rowDelete.total === start.total
  )
  await page.keyboard.press("Control+z")
  await settle()

  await page.mouse.click(at(300, 420).x, at(300, 420).y)
  await settle()
  await page.keyboard.press("Enter")
  await page.keyboard.press("Control+a")
  await settle()
  const cdp = await page.context().newCDPSession(page)
  const tap = async (point: { x: number; y: number }) => {
    await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: point.x, y: point.y }] })
    await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] })
    await settle()
  }
  const tapAll = await pointsNote(page)
  await tap(at(640, 640))
  const tapCleared = await pointsNote(page)
  await tap(at(640, 640))
  const tapExited = await pointsNote(page)
  await cdp.detach()
  gate(
    "taps on empty space clear the points, then leave point mode",
    `"${tapAll}", "${tapCleared}", then "${tapExited}"`,
    tapAll.startsWith("2 points") && tapCleared.startsWith("No points") && tapExited === ""
  )
  await page.mouse.click(at(300, 420).x, at(300, 420).y)
  await settle()
  await page.keyboard.press("Delete")
  await settle()
}

const pointEntryGates = async (page: Page, at: At, settle: () => Promise<void>) => {
  const start = await counts(page)
  const draw = async (y: number) => {
    await page.keyboard.press("p")
    await page.mouse.click(at(300, y).x, at(300, y).y)
    await page.mouse.click(at(400, y).x, at(400, y).y)
    await page.mouse.click(at(500, y).x, at(500, y).y)
    await page.keyboard.press("Enter")
    await settle()
    await page.keyboard.press("v")
    await settle()
  }
  const selectedName = async () => String(await page.evaluate("document.querySelector('.row.selected .row-name')?.textContent ?? ''"))
  await draw(300)
  const first = await selectedName()
  await draw(500)
  await page.keyboard.press("Enter")
  await settle()
  const entered = await pointsNote(page)
  await page.mouse.move(at(370, 470).x, at(370, 470).y)
  await page.mouse.down()
  await page.mouse.move(at(430, 530).x, at(430, 530).y, { steps: 6 })
  await page.mouse.up()
  await settle()
  const swept = await pointsNote(page)
  await page.mouse.click(at(640, 640).x, at(640, 640).y)
  await settle()
  const cleared = await pointsNote(page)
  await page.mouse.click(at(640, 640).x, at(640, 640).y)
  await settle()
  const left = await pointsNote(page)
  gate(
    "drag from empty space with no points selected stays in point mode",
    `"${entered}", "${swept}", "${cleared}", then "${left}"`,
    entered.startsWith("No points") && swept.startsWith("1 point") && cleared.startsWith("No points") && left === ""
  )

  await page.mouse.click(at(450, 500).x, at(450, 500).y)
  await settle()
  await page.keyboard.press("Enter")
  await settle()
  await page.mouse.dblclick(at(450, 300).x, at(450, 300).y)
  await settle()
  const other = await pointsNote(page)
  const name = await selectedName()
  gate(
    "double click on another path while editing points enters it",
    `"${other}", selected ${name}, first path ${first}`,
    other !== "" && name === first && first !== ""
  )

  const menuItems = async () =>
    (await page.evaluate("JSON.stringify(Array.from(document.querySelectorAll('.stage-menu .menu-item')).map((node) => node.textContent ?? ''))")) as string
  await page.mouse.click(at(640, 640).x, at(640, 640).y, { button: "right" })
  await settle()
  const emptyNote = await pointsNote(page)
  const emptyMenu = await menuItems()
  await page.keyboard.press("Escape")
  await settle()
  await page.mouse.click(at(450, 500).x, at(450, 500).y, { button: "right" })
  await settle()
  const otherNote = await pointsNote(page)
  const otherMenu = await menuItems()
  await page.keyboard.press("Escape")
  await settle()
  const stays = (await pointsNote(page)) !== ""
  gate(
    "right-click in point mode shows point actions and stays",
    `empty "${emptyNote}" ${emptyMenu}, other path "${otherNote}" ${otherMenu}, after Esc ${stays}`,
    emptyNote !== "" && otherNote !== "" && stays && emptyMenu.includes("Done") && otherMenu.includes("Done") &&
      emptyMenu.includes("Make corner") && !emptyMenu.includes("Fit canvas") && !otherMenu.includes("Paste")
  )

  const heard = async () => String(await page.evaluate("document.querySelector('.stage-points-live')?.textContent ?? ''"))
  await page.keyboard.press("Tab")
  await settle()
  const anchorSaid = await heard()
  await page.keyboard.press("Tab")
  await settle()
  const segmentSaid = await heard()
  await page.keyboard.press("Shift+Enter")
  await settle()
  const toggled = await heard()
  const toggledNote = await pointsNote(page)
  gate(
    "Tab focus is spoken and Shift+Enter selects a focused segment",
    `"${anchorSaid}", "${segmentSaid}", "${toggled}" (${toggledNote})`,
    anchorSaid === "Point 1 of 3, Corner" && segmentSaid === "Segment 1" && toggled === "Segment 1, selected" &&
      toggledNote.startsWith("1 segment")
  )

  await page.evaluate("document.documentElement.dataset.theme = 'dark'")
  await page.keyboard.press("Control+a")
  await page.mouse.click(at(300, 300).x, at(300, 300).y)
  await settle()
  const fills = String(await page.evaluate(`JSON.stringify({
    plain: getComputedStyle(document.querySelector('.ov-pt-anchor:not(.on)')).fill,
    on: getComputedStyle(document.querySelector('.ov-pt-anchor.on')).fill,
    sel: getComputedStyle(document.documentElement).getPropertyValue('--sel').trim()
  })`))
  await page.evaluate("delete document.documentElement.dataset.theme")
  const glyph = JSON.parse(fills) as { plain: string; on: string; sel: string }
  gate(
    "dark theme glyphs: white unselected, accent selected",
    fills,
    glyph.plain === "rgb(255, 255, 255)" && glyph.on !== glyph.plain && glyph.sel !== ""
  )
  await page.keyboard.press("Escape")
  await settle()
  const toastText = "document.querySelector('.toast')?.textContent ?? ''"
  const blockedNotice = async (key: string, text: string) => {
    await page.mouse.click(at(450, 300).x, at(450, 300).y)
    await settle()
    await page.keyboard.press(key)
    await settle()
    await page.keyboard.press("Enter")
    const shown = await waitFor(page, `(${toastText}).includes(${JSON.stringify(text)})`, 3000).then(() => true, () => false)
    const note = await pointsNote(page)
    await page.keyboard.press(key)
    await settle()
    return { shown, note }
  }
  const lockedTry = await blockedNotice("Control+Shift+L", "Unlock the path to edit points")
  const hiddenTry = await blockedNotice("Control+Shift+H", "Show the path to edit points")
  gate(
    "Enter on a locked or hidden path says why it cannot edit points",
    `locked ${lockedTry.shown} "${lockedTry.note}", hidden ${hiddenTry.shown} "${hiddenTry.note}"`,
    lockedTry.shown && hiddenTry.shown && lockedTry.note === "" && hiddenTry.note === ""
  )
  for (const y of [300, 500]) {
    await page.mouse.click(at(450, y).x, at(450, y).y)
    await settle()
    await page.keyboard.press("Delete")
    await settle()
  }
  const end = await counts(page)
  gate("point entry gates leave no shapes behind", `${end.total - start.total} new`, end.total === start.total)
}

const interactionGates = async (page: Page) => {
  const stage = (await page.locator(".stage").boundingBox())!
  const at = (x: number, y: number) => ({ x: stage.x + x, y: stage.y + y })
  const dragTo = async (from: { x: number; y: number }, to: { x: number; y: number }, steps = 8) => {
    await page.mouse.move(from.x, from.y)
    await page.mouse.down()
    await page.mouse.move(to.x, to.y, { steps })
    await page.mouse.up()
    await page.waitForTimeout(60)
  }
  const settle = () => page.waitForTimeout(80)
  await page.locator(".stage").click({ position: { x: 20, y: 20 } })
  await page.keyboard.press("Escape")
  if ((await counts(page)).total > 0) {
    await page.keyboard.press("Control+a")
    await page.keyboard.press("Delete")
    await settle()
  }

  await page.keyboard.press("r")
  await dragTo(at(300, 200), at(400.4, 300.6))
  await settle()
  const drawn = { w: await field(page, "Width"), h: await field(page, "Height") }
  const whole = Number.isInteger(await field(page, "X position")) && Number.isInteger(drawn.w) && Number.isInteger(drawn.h)
  gate("draw gives whole sizes", `${drawn.w} × ${drawn.h}`, whole && drawn.w > 90 && drawn.h > 90)
  const first = { y: await field(page, "Y position"), h: drawn.h }

  await page.keyboard.press("r")
  await page.mouse.move(at(430, 203).x, at(430, 203).y)
  await page.mouse.down()
  await page.mouse.move(at(470, 250).x, at(470, 250).y, { steps: 4 })
  await settle()
  const drawPill = String(await page.evaluate("(() => { const n = document.querySelector('.stage-pill'); return n === null || n.hidden ? '' : n.textContent })()"))
  await page.mouse.move(at(500, 298).x, at(500, 298).y, { steps: 4 })
  await page.mouse.up()
  await settle()
  const snapped = { y: await field(page, "Y position"), h: await field(page, "Height") }
  gate(
    "draw snaps to nearby edges",
    `top ${snapped.y} to ${first.y}, bottom ${snapped.y + snapped.h} to ${first.y + first.h}`,
    snapped.y === first.y && snapped.y + snapped.h === first.y + first.h
  )
  await page.keyboard.press("v")
  await page.mouse.move(at(465, 250).x, at(465, 250).y)
  await page.mouse.down()
  await page.mouse.move(at(485, 262).x, at(485, 262).y, { steps: 4 })
  await settle()
  const movePill = String(await page.evaluate("(() => { const n = document.querySelector('.stage-pill'); return n === null || n.hidden ? '' : n.textContent })()"))
  await page.mouse.up()
  await settle()
  const moved = { x: await field(page, "X position"), y: await field(page, "Y position") }
  const pillHidden = await page.evaluate("document.querySelector('.stage-pill')?.hidden === true")
  gate(
    "size pill on draw and move",
    `draw "${drawPill}", move "${movePill}" at ${moved.x}, ${moved.y}, hidden after ${pillHidden}`,
    /^\d+ × \d+$/.test(drawPill) && movePill === `${moved.x}, ${moved.y}` && pillHidden === true
  )
  await page.keyboard.press("Delete")
  await settle()

  await page.keyboard.press("r")
  await page.mouse.move(at(stage.width - 60, stage.height - 60).x, at(stage.width - 60, stage.height - 60).y)
  await page.mouse.down()
  await page.mouse.move(at(stage.width - 28, stage.height - 28).x, at(stage.width - 28, stage.height - 28).y, { steps: 4 })
  await settle()
  const edgePill = await page.locator(".stage-pill").boundingBox()
  await page.mouse.up()
  await settle()
  const inside = edgePill !== null && edgePill.x >= stage.x && edgePill.y >= stage.y &&
    edgePill.x + edgePill.width <= stage.x + stage.width && edgePill.y + edgePill.height <= stage.y + stage.height
  gate(
    "size pill stays inside the stage",
    edgePill === null ? "no pill" : `pill ${Math.round(edgePill.x - stage.x)}..${Math.round(edgePill.x + edgePill.width - stage.x)}, ${
      Math.round(edgePill.y - stage.y)
    }..${Math.round(edgePill.y + edgePill.height - stage.y)} in ${stage.width} × ${stage.height}`,
    inside
  )
  await page.keyboard.press("Delete")
  await settle()

  {
    await page.keyboard.press("r")
    await dragTo(at(300, 200), at(420, 260))
    await settle()
    await page.keyboard.press("v")
    const plain = { w: await field(page, "Width"), h: await field(page, "Height") }
    await page.keyboard.press("Shift+R")
    await settle()
    const quarter = { r: await field(page, "Rotation"), w: await field(page, "Width"), h: await field(page, "Height") }
    const turnedFrame = String(await page.evaluate("document.querySelector('.stage-overlay g.ov-turn')?.getAttribute('transform') ?? ''"))
    await page.click("[aria-label='Rotation']")
    await page.fill("[aria-label='Rotation']", "30+15")
    await page.keyboard.press("Enter")
    await settle()
    const summed = await field(page, "Rotation")
    await page.click("[aria-label='Reset rotation']")
    await settle()
    const reset = await field(page, "Rotation")
    const plainFrame = await page.evaluate("document.querySelector('.stage-overlay g.ov-turn')?.hasAttribute('transform') === true")
    await page.locator(".stage").click({ position: { x: 20, y: 20 } })
    await page.keyboard.press("Control+z")
    await settle()
    await page.mouse.click(at(360, 230).x, at(360, 230).y)
    await settle()
    const undone = await field(page, "Rotation")
    gate(
      "rotation: Shift+R, typed sum, reset and undo",
      `quarter ${quarter.r}° ${quarter.w} × ${quarter.h} "${turnedFrame}", typed ${summed}, reset ${reset} frame ${plainFrame}, undo ${undone}`,
      quarter.r === 90 && quarter.w === plain.w && quarter.h === plain.h && turnedFrame.startsWith("rotate(90 ") &&
        summed === 45 && reset === 0 && plainFrame === false && undone === 45
    )
    await page.keyboard.press("Delete")
    await settle()
  }

  {
    await page.keyboard.press("r")
    await dragTo(at(300, 200), at(420, 260))
    await settle()
    await page.keyboard.press("v")
    await page.mouse.move(at(431, 271).x, at(431, 271).y)
    await settle()
    const turnCorner = async () => String(await page.evaluate(`(() => {
      const cursor = [...document.querySelectorAll('.stage, .stage *')].map((e) => e.style.cursor).find((c) => c.includes('alias')) ?? ''
      const svg = decodeURIComponent(cursor)
      if (cursor === '') return ''
      if (svg.includes('matrix(-1 0 0 -1 200 200)')) return 'se'
      if (svg.includes('matrix(-1 0 0 1 200 0)')) return 'ne'
      if (svg.includes('matrix(1 0 0 -1 0 200)')) return 'sw'
      return 'nw'
    })()`))
    const hoverCursor = await turnCorner()
    await page.mouse.down()
    await page.mouse.move(at(400, 300).x, at(400, 300).y, { steps: 4 })
    await page.mouse.move(at(322, 300).x, at(322, 300).y, { steps: 4 })
    await settle()
    const dragCursor = await turnCorner()
    const turnPill = String(await page.evaluate("(() => { const p = document.querySelector('.stage-pill'); return p && !p.hidden ? p.textContent : '' })()"))
    const dragFrame = String(await page.evaluate("document.querySelector('.stage-overlay g.ov-turn')?.getAttribute('transform') ?? ''"))
    await page.mouse.up()
    await settle()
    const turned = await field(page, "Rotation")
    await page.locator(".stage").click({ position: { x: 20, y: 20 } })
    await page.keyboard.press("Control+z")
    await settle()
    await page.mouse.click(at(360, 230).x, at(360, 230).y)
    await settle()
    const back = await field(page, "Rotation")
    gate(
      "rotation: drag outside a corner, pill, pull to 90 and undo",
      `cursor ${hoverCursor || "missing"} then ${dragCursor || "missing"}, pill "${turnPill}", frame "${dragFrame}", angle ${turned}, undo ${back}`,
      hoverCursor === "se" && dragCursor === "sw" && turnPill === "90°" && dragFrame.startsWith("rotate(90 ") && turned === 90 && back === 0
    )
    await page.keyboard.press("Delete")
    await settle()
  }

  {
    await page.keyboard.press("r")
    await dragTo(at(300, 200), at(420, 260))
    await settle()
    await page.keyboard.press("v")
    await page.click("[aria-label='Rotation']")
    await page.fill("[aria-label='Rotation']", "30")
    await page.keyboard.press("Enter")
    await settle()
    const start = { w: await field(page, "Width"), h: await field(page, "Height") }
    const grip = await page.locator(".stage-overlay .ov-handle-e").boundingBox()
    let sizePill = ""
    if (grip !== null) {
      const cx = grip.x + grip.width / 2
      const cy = grip.y + grip.height / 2
      const reach = 40
      await page.mouse.move(cx, cy)
      await page.mouse.down()
      await page.mouse.move(cx + reach * Math.cos(Math.PI / 6), cy + reach * Math.sin(Math.PI / 6), { steps: 6 })
      await settle()
      sizePill = String(await page.evaluate("(() => { const p = document.querySelector('.stage-pill'); return p && !p.hidden ? p.textContent : '' })()"))
      await page.mouse.up()
      await settle()
    }
    const end = { r: await field(page, "Rotation"), w: await field(page, "Width"), h: await field(page, "Height") }
    gate(
      "rotation: handle drag on a 30° shape resizes its own width",
      `start ${start.w} × ${start.h}, pill "${sizePill}", end ${end.w} × ${end.h} at ${end.r}°`,
      grip !== null && end.r === 30 && end.h === start.h && end.w > start.w + 10 && sizePill === `${end.w} × ${end.h}`
    )
    await page.keyboard.press("Delete")
    await settle()
  }
  await page.mouse.click(at(350, 250).x, at(350, 250).y)
  await settle()

  await page.click("[aria-label='X position']")
  await page.fill("[aria-label='X position']", "333")
  await page.mouse.click(at(620, 660).x, at(620, 660).y)
  await settle()
  await page.keyboard.press("Control+a")
  await settle()
  const blurred = await field(page, "X position")
  gate("field keeps its value when the canvas takes the click", String(blurred), blurred === 333)
  await page.keyboard.press("Escape")

  await page.keyboard.press("r")
  await dragTo(at(500, 450), at(506, 456), 4)
  await settle()
  await page.keyboard.press("v")
  const tinyBefore = { x: await field(page, "X position"), w: await field(page, "Width") }
  await dragTo(at(503, 453), at(553, 453))
  await settle()
  const tinyAfter = { x: await field(page, "X position"), w: await field(page, "Width") }
  gate(
    "small shape moves instead of resizing",
    `x ${tinyBefore.x} to ${tinyAfter.x}, w ${tinyBefore.w} to ${tinyAfter.w}`,
    tinyAfter.x - tinyBefore.x >= 45 && tinyAfter.w === tinyBefore.w
  )

  await page.keyboard.press("r")
  await dragTo(at(150, 350), at(550, 600))
  await settle()
  await page.keyboard.press("Control+Shift+l")
  await settle()
  await page.keyboard.press("r")
  await dragTo(at(300, 450), at(340, 490))
  await settle()
  await page.keyboard.press("v")
  await page.keyboard.press("Escape")
  await page.mouse.move(at(280, 430).x, at(280, 430).y)
  await page.mouse.down()
  const lags: Array<string> = []
  for (let i = 1; i <= 8; i++) {
    await page.mouse.move(at(280 + i * 10, 430 + i * 10).x, at(280 + i * 10, 430 + i * 10).y)
    await page.waitForTimeout(40)
    const width = Number(await page.getAttribute(".ov-marquee", "width"))
    if (i > 1 && Math.abs(width - i * 10) > 1) lags.push(`step ${i}: ${width}`)
  }
  await page.mouse.up()
  await settle()
  gate("marquee overlay follows every step", lags.length === 0 ? "all 7 steps match" : lags.join(", "), lags.length === 0)
  const marquee = await counts(page)
  const marqueeX = marquee.selected === 1 ? await field(page, "X position") : NaN
  gate(
    "marquee starts on a locked shape",
    `${marquee.selected} selected`,
    marquee.selected === 1 && marqueeX > 250
  )
  await page.keyboard.press("Escape")

  await page.keyboard.press("p")
  const before = await counts(page)
  await page.mouse.click(at(450, 90).x, at(450, 90).y)
  await page.mouse.click(at(530, 120).x, at(530, 120).y)
  await page.mouse.click(at(510, 190).x, at(510, 190).y)
  await page.mouse.dblclick(at(450, 210).x, at(450, 210).y)
  await settle()
  const path = await counts(page)
  const penKept = await pressedTool(page, "Path (P)")
  gate("double-click finishes a path and keeps the pen", `${before.total} to ${path.total}, pen ${penKept}`, path.total === before.total + 1 && penKept)
  await page.keyboard.press("v")
  await page.keyboard.press("Escape")
  await curveGates(page, at, dragTo, settle)
  await pointKeyGates(page, at, dragTo, settle)
  await pointEntryGates(page, at, settle)

  await page.keyboard.press("t")
  await page.mouse.click(at(60, 80).x, at(60, 80).y)
  await settle()
  const editorOpen = await page.evaluate("(() => { const node = document.querySelector('.stage-text'); return node !== null && !node.hidden && document.activeElement === node })()")
  await page.keyboard.type("hover rpt")
  const toolKept = !(await pressedTool(page, "Rectangle (R)"))
  await page.keyboard.press("Escape")
  await settle()
  const typed = await counts(page)
  const textValue = await page.inputValue("[aria-label='Text content']").catch(() => "")
  gate(
    "text tool types in place",
    `editor ${editorOpen}, tool keys quiet ${toolKept}, text "${textValue}"`,
    editorOpen === true && toolKept && typed.total === path.total + 1 && textValue === "hover rpt"
  )
  const editorUp = "(() => { const node = document.querySelector('.stage-text'); return node !== null && !node.hidden && document.activeElement === node })()"
  const textBox = await page.evaluate<{ x: number; y: number; width: number; height: number }>(
    "(() => { const n = document.querySelector('.ov-selection'); return { x: Number(n.getAttribute('x')), y: Number(n.getAttribute('y')), width: Number(n.getAttribute('width')), height: Number(n.getAttribute('height')) } })()"
  )
  const opens: Array<string> = []
  for (const dx of [textBox.width / 2, 2]) {
    await page.keyboard.press("Escape")
    await page.mouse.click(stage.x + textBox.x + textBox.width / 2, stage.y + textBox.y + textBox.height / 2)
    await settle()
    await page.mouse.dblclick(stage.x + textBox.x + dx, stage.y + textBox.y + textBox.height / 2)
    await page.waitForTimeout(150)
    opens.push(String(await page.evaluate(editorUp)))
    await page.keyboard.press("Escape")
    await settle()
  }
  gate("double-click opens a selected text", `centre ${opens[0]}, edge ${opens[1]}`, opens.every((open) => open === "true"))
  await page.keyboard.press("Escape")

  {
    const middle = { x: stage.x + textBox.x + textBox.width / 2, y: stage.y + textBox.y + textBox.height / 2 }
    await page.waitForTimeout(600)
    await page.mouse.click(middle.x, middle.y)
    await settle()
    await page.click("[aria-label='Rotation']")
    await page.fill("[aria-label='Rotation']", "30")
    await page.keyboard.press("Enter")
    await settle()
    const high = await field(page, "Height")
    await page.mouse.dblclick(middle.x, middle.y)
    await page.waitForTimeout(150)
    const open = String(await page.evaluate(editorUp))
    const turn = String(await page.evaluate("document.querySelector('.stage-text')?.style.transform ?? ''"))
    await page.keyboard.press("End")
    await page.keyboard.type(" and more")
    await page.keyboard.press("Escape")
    await settle()
    const editorShut = String(await page.evaluate(editorUp))
    if ((await page.locator("[aria-label='Rotation']").count()) === 0) {
      await page.mouse.click(middle.x, middle.y)
      await settle()
    }
    const after = { r: await field(page, "Rotation"), h: await field(page, "Height") }
    const kept = await page.inputValue("[aria-label='Text content']").catch(() => "")
    gate(
      "rotation: a turned text edits in a turned box",
      `editor ${open} "${turn}", closed ${editorShut === "false"}, text "${kept}", height ${high} to ${after.h} at ${after.r}°`,
      open === "true" && editorShut === "false" && turn.startsWith("rotate(30deg)") && kept === "hover rpt and more" && after.h > high && after.r === 30
    )
    await page.locator(".stage").click({ position: { x: 20, y: 20 } })
    await page.keyboard.press("Control+z")
    await settle()
    await page.keyboard.press("Control+z")
    await settle()
    await page.keyboard.press("Escape")
  }

  const keepStart = await counts(page)
  await page.click("[aria-label='Rectangle (R)']")
  await dragTo(at(60, 500), at(110, 540))
  await dragTo(at(130, 500), at(180, 540))
  await settle()
  const rectKept = await pressedTool(page, "Rectangle (R)")
  await page.keyboard.press("Escape")
  await settle()
  const selectBack = await pressedTool(page, "Select (V)")
  const keepEnd = await counts(page)
  gate(
    "a draw tool stays on after each draft",
    `${keepEnd.total - keepStart.total} drawn, kept ${rectKept}, select after Escape ${selectBack}`,
    keepEnd.total === keepStart.total + 2 && rectKept && selectBack
  )
  const labelBefore = await counts(page)
  const labelText = String(await page.textContent(".stage-frame-label"))
  await page.click(".stage-frame-label")
  await settle()
  const labelAfter = await counts(page)
  const canvasShown = await page.locator("[aria-label='Canvas width']").isVisible()
  gate(
    "frame label shows canvas settings",
    `"${labelText}", ${labelBefore.selected} to ${labelAfter.selected} selected, canvas fields ${canvasShown}`,
    /^Canvas · \d+ × \d+$/.test(labelText) && labelBefore.selected > 0 && labelAfter.selected === 0 && canvasShown
  )
  await page.keyboard.press("Escape")

  const png = Buffer.from(String(await page.evaluate(`(() => {
    const canvas = document.createElement("canvas")
    canvas.width = 300
    canvas.height = 150
    const ctx = canvas.getContext("2d")
    ctx.fillStyle = "#3a7"
    ctx.fillRect(0, 0, 300, 150)
    ctx.fillStyle = "#a37"
    ctx.fillRect(150, 0, 150, 150)
    return canvas.toDataURL("image/png").split(",")[1]
  })()`)), "base64")
  const imageStart = await counts(page)
  const chooser = page.waitForEvent("filechooser")
  await page.keyboard.press("i")
  await page.mouse.click(at(420, 260).x, at(420, 260).y)
  await (await chooser).setFiles({ name: "crop.png", mimeType: "image/png", buffer: png })
  await waitFor(page, `(${countsText}).startsWith("${imageStart.total + 1}")`)
  await settle()
  await page.keyboard.press("v")
  const image = { x: await field(page, "X position"), w: await field(page, "Width") }
  const cropOpen = "document.querySelector('.stage-crop')?.hidden === false"
  const cropWindow = async () => (await page.locator(".stage-crop .crop-window").boundingBox())!
  await page.mouse.dblclick(at(420, 260).x, at(420, 260).y)
  await settle()
  const opened = await page.evaluate(cropOpen)
  const frame = await cropWindow()
  await dragTo({ x: frame.x + 1, y: frame.y + frame.height / 2 }, { x: frame.x + 21, y: frame.y + frame.height / 2 })
  await page.keyboard.press("Enter")
  await settle()
  const cropped = { x: await field(page, "X position"), w: await field(page, "Width"), open: await page.evaluate(cropOpen) }
  await page.keyboard.press("Control+z")
  await settle()
  const undone = await field(page, "Width")
  gate(
    "crop from an edge in one undo step",
    `open ${opened}, x ${image.x} to ${cropped.x}, w ${image.w} to ${cropped.w}, closed ${!cropped.open}, undo w ${undone}`,
    opened === true && cropped.x > image.x && cropped.w < image.w && Math.abs(cropped.x + cropped.w - image.x - image.w) <= 1 &&
      cropped.open === false && undone === image.w
  )
  await page.getByRole("button", { name: "Crop", exact: true }).click()
  await settle()
  const viaBar = await page.evaluate(cropOpen)
  const again = await cropWindow()
  await dragTo({ x: again.x + again.width - 1, y: again.y + again.height / 2 }, { x: again.x + again.width - 25, y: again.y + again.height / 2 })
  await page.keyboard.press("Escape")
  await settle()
  const kept = { w: await field(page, "Width"), open: await page.evaluate(cropOpen) }
  gate("crop button opens and Escape cancels", `open ${viaBar}, w ${image.w} to ${kept.w}, closed ${!kept.open}`, viaBar === true && kept.w === image.w && kept.open === false)
  await page.keyboard.press("Delete")
  await settle()

  await page.mouse.move(at(540, 680).x, at(540, 680).y)
  await settle()
  const left = await cursorAt(page)
  await page.click(".panel-left .panel-title")
  await page.mouse.move(at(640, 680).x, at(640, 680).y)
  await settle()
  const panFrom = await cursorAt(page)
  const scale = (panFrom.x - left.x) / 100
  await page.keyboard.down("Space")
  await page.mouse.down()
  await page.mouse.move(at(540, 630).x, at(540, 630).y, { steps: 6 })
  await page.mouse.up()
  await page.keyboard.up("Space")
  await page.mouse.move(at(640, 681).x, at(640, 681).y)
  await page.mouse.move(at(640, 680).x, at(640, 680).y)
  await settle()
  const panTo = await cursorAt(page)
  const focus = String(await page.evaluate("document.activeElement?.tagName ?? ''"))
  await page.mouse.down()
  await page.mouse.move(at(620, 660).x, at(620, 660).y, { steps: 4 })
  await page.mouse.up()
  const after = await cursorAt(page)
  const stuck = Math.abs(after.x - (panTo.x - 20 * scale)) > 3 * scale
  const slack = 2 * scale + 1
  gate(
    "space pans from anywhere and lets go",
    `world moved ${panTo.x - panFrom.x}, ${panTo.y - panFrom.y} at ${scale.toFixed(2)}/px; focus ${focus}; stuck ${stuck}`,
    Math.abs(panTo.x - panFrom.x - 100 * scale) <= slack && Math.abs(panTo.y - panFrom.y - 50 * scale) <= slack && !stuck
  )
  await page.keyboard.press("Escape")
}

const listNames = (page: Page): Promise<Array<string>> =>
  page.evaluate(
    "Array.from(document.querySelectorAll('.panel-left li.row')).sort((a, b) => Number(a.dataset.index) - Number(b.dataset.index)).map((row) => row.querySelector('.row-name')?.textContent ?? '')"
  )

const rowBox = async (page: Page, index: number) =>
  (await page.locator(`.panel-left li.row[data-index='${index}']`).boundingBox())!

const dimRows = async (page: Page): Promise<string> =>
  String(
    await page.evaluate(
      "Array.from(document.querySelectorAll('.panel-left li.row')).filter((row) => Number(getComputedStyle(row).opacity) < 0.6).map((row) => row.dataset.index).sort().join(',')"
    )
  )

const dragRow = async (page: Page, from: number, to: { x: number; y: number }, beforeUp?: () => Promise<void>) => {
  const box = await rowBox(page, from)
  await page.mouse.move(box.x + 60, box.y + box.height / 2)
  await page.mouse.down()
  await page.mouse.move(box.x + 60, box.y + box.height / 2 + 6, { steps: 2 })
  await page.mouse.move(to.x, to.y, { steps: 6 })
  const line = Boolean(await page.evaluate("document.querySelector('.drop-line:not([hidden])') !== null"))
  const dim = await dimRows(page)
  if (beforeUp !== undefined) await beforeUp()
  await page.mouse.up()
  return { line, dim, after: await dimRows(page) }
}

const clearStage = async (page: Page) => {
  await page.bringToFront()
  await page.locator(".stage").click({ position: { x: 20, y: 20 } })
  await page.keyboard.press("Escape")
  for (const unlock of await page.locator(".panel-left [aria-label^='Unlock ']").all()) await unlock.click({ force: true })
  await page.locator(".stage").click({ position: { x: 20, y: 20 } })
  if ((await counts(page)).total > 0) {
    await page.keyboard.press("Control+a")
    await page.keyboard.press("Delete")
    await page.waitForTimeout(150)
  }
}

const releaseGates = async (page: Page) => {
  const rounds = 5
  const stage = (await page.locator(".stage").boundingBox())!
  const at = (x: number, y: number) => ({ x: stage.x + x, y: stage.y + y })
  const settle = () => page.waitForTimeout(150)
  const shiftClick = async (x: number, y: number) => {
    await page.keyboard.down("Shift")
    await page.mouse.click(x, y)
    await page.keyboard.up("Shift")
  }
  const box = async () => (await page.locator("[aria-label='X position']").count()) === 0 ? "none" : [await field(page, "X position"), await field(page, "Y position"), await field(page, "Width"), await field(page, "Height")].join(",")
  const rect = async (from: { x: number; y: number }, to: { x: number; y: number }) => {
    await page.keyboard.press("r")
    await page.mouse.move(from.x, from.y)
    await page.mouse.down()
    await page.mouse.move(to.x, to.y, { steps: 4 })
    await page.mouse.up()
    await settle()
    await page.keyboard.press("v")
    await page.keyboard.press("Escape")
    await settle()
  }
  await clearStage(page)
  await page.click("[aria-label='Zoom to fit']")
  await page.locator(".stage").click({ position: { x: 20, y: 20 } })
  await page.keyboard.press("Control+0")
  await settle()
  const zoom = String(await page.evaluate("document.querySelector('.bottom')?.textContent ?? ''"))
  await rect(at(100, 100), at(260, 220))
  const centre = at(180, 160)
  const far = at(420, 380)
  await page.mouse.click(centre.x, centre.y)
  await settle()
  const start = await box()

  let still = 0
  for (let i = 0; i < rounds; i++) {
    await page.keyboard.press("Escape")
    await page.mouse.move(at(40, 300).x, at(40, 300).y)
    await settle()
    await page.mouse.click(centre.x, centre.y)
    await page.mouse.move(far.x, far.y)
    await settle()
    if ((await box()) === start) still++
  }
  gate("click then move leaves a shape in place", `${still}/${rounds}`, still === rounds)

  let sized = 0
  for (let i = 0; i < rounds; i++) {
    await page.mouse.click(centre.x, centre.y)
    await settle()
    const corner = at(260, 220)
    await page.mouse.click(corner.x, corner.y)
    await page.mouse.move(far.x, far.y)
    await settle()
    if ((await box()) === start) sized++
  }
  gate("click on a handle then move keeps the size", `${sized}/${rounds}`, sized === rounds)

  let empty = 0
  for (let i = 0; i < rounds; i++) {
    await page.keyboard.press("Escape")
    const blank = at(40, 300)
    await page.mouse.move(blank.x, blank.y)
    await settle()
    await page.mouse.click(blank.x, blank.y)
    await page.mouse.move(at(320, 60).x, at(320, 60).y)
    await settle()
    if ((await counts(page)).selected === 0) empty++
  }
  gate("click on the canvas then move selects nothing", `${empty}/${rounds}`, empty === rounds)

  await rect(at(320, 100), at(420, 200))
  const other = at(370, 150)
  await page.mouse.click(centre.x, centre.y)
  await shiftClick(other.x, other.y)
  await settle()
  const pair = (await counts(page)).selected
  const groupX = await field(page, "X position")
  const groupY = await field(page, "Y position")
  await page.keyboard.down("Shift")
  await page.mouse.move(centre.x, centre.y)
  await page.mouse.down()
  await page.mouse.move(centre.x + 120, centre.y + 9, { steps: 8 })
  await page.mouse.up()
  await page.keyboard.up("Shift")
  await settle()
  const kept = (await counts(page)).selected
  const dx = (await field(page, "X position")) - groupX
  const dy = (await field(page, "Y position")) - groupY
  gate(
    "Shift drag moves the whole selection on one axis",
    `selected ${pair} then ${kept}, moved ${dx},${dy}${zoom.includes("100%") ? "" : " not at 100%"}`,
    pair === 2 && kept === 2 && Math.abs(dx - 120) <= 1 && dy === 0
  )
  const moved = at(180 + dx, 160)
  await shiftClick(moved.x, moved.y)
  await settle()
  const dropped = (await counts(page)).selected
  await shiftClick(moved.x, moved.y)
  await settle()
  const added = (await counts(page)).selected
  gate("Shift click without a drag toggles a shape", `${dropped} then ${added}`, dropped === 1 && added === 2)

  const rail = (await page.locator(".rail").boundingBox())!
  await page.mouse.move(rail.x + rail.width / 2, rail.y + rail.height - 20)
  await page.mouse.down()
  await page.mouse.move(stage.x + 40, stage.y + 40, { steps: 10 })
  await page.mouse.up()
  const text = String(await page.evaluate("document.getSelection()?.toString() ?? ''"))
  await page.evaluate("document.getSelection()?.selectAllChildren(document.querySelector('.bottom'))")
  await page.mouse.click(at(40, 300).x, at(40, 300).y)
  const cleared = String(await page.evaluate("document.getSelection()?.toString() ?? ''"))
  gate("a drag across the shell selects no text", `"${text.slice(0, 40)}", after a stage press "${cleared.slice(0, 40)}"`, text === "" && cleared === "")
}

const listDragGates = async (page: Page) => {
  const stage = (await page.locator(".stage").boundingBox())!
  const settle = () => page.waitForTimeout(150)
  await clearStage(page)
  for (let i = 0; i < 6; i++) {
    await page.keyboard.press("r")
    await page.mouse.move(stage.x + 80 + i * 30, stage.y + 80)
    await page.mouse.down()
    await page.mouse.move(stage.x + 100 + i * 30, stage.y + 110, { steps: 3 })
    await page.mouse.up()
    await settle()
    await page.keyboard.press("v")
    await page.keyboard.press("Escape")
    await settle()
  }
  await waitFor(page, "document.querySelectorAll('.panel-left li.row').length === 6")
  const start = await listNames(page)

  await page.locator(".panel-left li.row[data-index='3'] .row-tool[aria-label^='Lock ']").click({ force: true })
  await waitFor(page, "document.querySelector(\".panel-left li.row[data-index='3'] [aria-label^='Unlock ']\") !== null")
  const top = await rowBox(page, 0)
  const single = await dragRow(page, 3, { x: top.x + 60, y: top.y + 4 })
  await settle()
  const moved = await listNames(page)
  gate(
    "list drag moves a locked row with a drop line",
    moved.join(" "),
    single.line && moved[0] === start[3] && moved.slice(1).join(" ") === start.filter((_, i) => i !== 3).join(" ")
  )
  await page.keyboard.press("Control+z")
  await settle()
  gate("one undo puts a dragged row back", (await listNames(page)).join(" "), (await listNames(page)).join(" ") === start.join(" "))

  await page.locator(".panel-left li.row[data-index='1'] .row-main").click()
  await page.locator(".panel-left li.row[data-index='4'] .row-main").click({ modifiers: ["Control"] })
  await settle()
  const last = await rowBox(page, 5)
  const pair = await dragRow(page, 1, { x: last.x + 60, y: last.y + last.height - 3 })
  await settle()
  const group = await listNames(page)
  const kept = start.filter((_, i) => i !== 1 && i !== 4)
  gate(
    "list drag keeps the order of several rows",
    group.join(" "),
    group.join(" ") === [...kept, start[1], start[4]].join(" ") && (await counts(page)).selected === 2
  )
  await page.keyboard.press("Control+z")
  await settle()

  const before = await listNames(page)
  const cancelled = await dragRow(page, 0, { x: last.x + 60, y: last.y + last.height - 3 }, () => page.keyboard.press("Escape"))
  await settle()
  gate("Escape cancels a list drag", (await listNames(page)).join(" "), (await listNames(page)).join(" ") === before.join(" "))
  gate(
    "list drag dims the moving rows until drop or Escape",
    `one ${single.dim}, two ${pair.dim}, cancel ${cancelled.dim}, after "${single.after}${pair.after}${cancelled.after}"`,
    single.dim === "3" && pair.dim === "1,4" && cancelled.dim === "0" && single.after + pair.after + cancelled.after === ""
  )
}

const raceGates = async (page: Page) => {
  const rounds = 10
  const stage = (await page.locator(".stage").boundingBox())!
  const at = (x: number, y: number) => ({ x: stage.x + x, y: stage.y + y })
  const settle = () => page.waitForTimeout(120)
  const centre = at(160, 150)
  const draw = async () => {
    await page.keyboard.press("r")
    await page.mouse.move(at(100, 100).x, at(100, 100).y)
    await page.mouse.down()
    await page.mouse.move(at(220, 200).x, at(220, 200).y, { steps: 4 })
    await page.mouse.up()
    await settle()
    await page.keyboard.press("v")
    await page.keyboard.press("Escape")
    await settle()
  }
  await page.bringToFront()
  await page.locator(".stage").click({ position: { x: 20, y: 20 } })
  await page.keyboard.press("Escape")
  if ((await counts(page)).total > 0) {
    await page.keyboard.press("Control+a")
    await page.keyboard.press("Delete")
    await settle()
  }

  let deleted = 0
  for (let i = 0; i < rounds; i++) {
    await draw()
    const before = (await counts(page)).total
    await page.mouse.click(centre.x, centre.y)
    await page.keyboard.press("Delete")
    await settle()
    if ((await counts(page)).total === before - 1) deleted++
  }
  gate("Delete in the same tick as a click", `${deleted}/${rounds}`, deleted === rounds)

  await draw()
  await page.mouse.click(centre.x, centre.y)
  await settle()
  const y0 = await field(page, "Y position")
  let nudged = 0
  for (let i = 0; i < rounds; i++) {
    await page.keyboard.press("Escape")
    await settle()
    await page.mouse.click(centre.x, centre.y)
    await page.keyboard.press("ArrowDown")
    await settle()
    if ((await field(page, "Y position")) === y0 + i + 1) nudged++
  }
  gate("Arrow in the same tick as a click", `${nudged}/${rounds}`, nudged === rounds)

  let locked = 0
  const lockedRow = "document.querySelector(\".panel-left [aria-label^='Unlock ']\") !== null"
  for (let i = 0; i < rounds; i++) {
    await page.keyboard.press("Escape")
    await settle()
    await page.mouse.click(centre.x, centre.y)
    await page.keyboard.press("Control+Shift+l")
    await settle()
    if (await page.evaluate(lockedRow)) locked++
    const unlock = page.locator("[aria-label^='Unlock ']").first()
    if (await unlock.count() > 0) await unlock.click()
    await settle()
  }
  gate("lock in the same tick as a click", `${locked}/${rounds}`, locked === rounds)

  await page.mouse.click(centre.x, centre.y)
  await settle()
  const x0 = await field(page, "X position")
  let undone = 0
  for (let i = 0; i < rounds; i++) {
    await page.mouse.move(centre.x, centre.y)
    await page.mouse.down()
    await page.mouse.move(centre.x + 40, centre.y, { steps: 4 })
    await page.mouse.up()
    await page.keyboard.press("Control+z")
    await settle()
    if ((await field(page, "X position")) === x0) undone++
  }
  gate("undo in the same tick as a drag", `${undone}/${rounds}`, undone === rounds)

  let copies = 0
  for (let i = 0; i < rounds; i++) {
    await page.keyboard.press("Escape")
    await settle()
    const before = (await counts(page)).total
    await page.mouse.click(centre.x, centre.y)
    await page.keyboard.press("Control+d")
    await settle()
    if ((await counts(page)).total === before + 1) copies++
  }
  gate("duplicate in the same tick as a click", `${copies}/${rounds}`, copies === rounds)
  await page.keyboard.press("Escape")
  await page.mouse.move(centre.x + 1, centre.y + 1)
  await page.mouse.move(centre.x, centre.y)
  await settle()
  const hoverShown = "document.querySelector('.stage .ov-hover')?.getAttribute('visibility') === 'visible'"
  const before = await page.evaluate(hoverShown)
  await page.mouse.wheel(0, 600)
  await page.waitForTimeout(250)
  const after = await page.evaluate(hoverShown)
  gate("hover clears when a wheel pan moves the shape away", `before ${before}, after ${after}`, before === true && after === false)
  await page.mouse.wheel(0, -600)
  await settle()
  await page.keyboard.press("Control+a")
  await page.keyboard.press("Delete")
  await settle()
}

const projectGates = async (page: Page) => {
  const ready = "document.querySelector('.bottom .counts') !== null && document.querySelector('.loading') === null"
  const rows = () =>
    page.evaluate("Array.from(document.querySelectorAll('.projects-dialog .project-title')).map((node) => node.textContent ?? '')") as Promise<Array<string>>
  const title = () => page.evaluate("document.querySelector('.top .project-name')?.textContent ?? ''") as Promise<string>
  const settle = () => page.waitForTimeout(200)
  await page.bringToFront()
  await page.keyboard.press("Escape")
  const ownName = await title()
  await page.click("[aria-label='Project menu']")
  await page.getByRole("menuitem", { name: /All projects/ }).click()
  await waitFor(page, "document.querySelectorAll('.projects-dialog .project-row').length >= 2", 5000).catch(() => -1)
  const listed = await rows()
  const meta = String(await page.evaluate("document.querySelector('.projects-dialog .project-meta')?.textContent ?? ''"))
  const other = listed.find((name) => name !== ownName) ?? ""
  await page.fill("[aria-label='Search projects']", other)
  await settle()
  const found = await rows()
  const tally = String(await page.evaluate("document.querySelector('.projects-dialog .projects-count')?.textContent ?? ''"))
  const pencil = Boolean(await page.evaluate(`document.querySelector("[aria-label='Rename ${other}'] path")?.getAttribute("d")?.startsWith("M5 19l1.2") ?? false`))
  gate(
    "all projects lists and searches",
    `${listed.length} listed, meta "${meta}", search "${other}" shows ${found.join(", ")}, "${tally}", pencil ${pencil}`,
    listed.length >= 2 && listed.includes(ownName) && /shape/.test(meta) && found.length === 1 && found[0] === other &&
      tally === `1 of ${listed.length} projects` && pencil
  )

  const dialogOpen = "document.querySelector('.projects-dialog')?.open === true"
  const openFromList = async (name: string) => {
    if (!(await page.evaluate(dialogOpen))) {
      await page.click("[aria-label='Project menu']")
      await page.getByRole("menuitem", { name: /All projects/ }).click()
    }
    await page.click(`[aria-label='Open ${name}']`)
    await waitFor(page, `${ready} && (document.querySelector('.top .project-name')?.textContent ?? '') === ${JSON.stringify(name)}`, 10_000).catch(() => -1)
    await settle()
    return { name: await title(), shut: !(await page.evaluate(dialogOpen)) }
  }
  const away = await openFromList(other)
  const back = await openFromList(ownName)
  gate(
    "open from all projects closes the dialog",
    `${away.name} closed ${away.shut}, ${back.name} closed ${back.shut}`,
    away.name === other && away.shut && back.name === ownName && back.shut
  )

  const undoText = "document.querySelector(\".top [aria-label^='Undo']\")?.getAttribute('aria-label') ?? ''"
  const kept = await counts(page)
  const box = (await page.locator(".stage").boundingBox())!
  await page.keyboard.press("p")
  await page.mouse.click(box.x + 300, box.y + 300)
  await page.mouse.click(box.x + 400, box.y + 340)
  await settle()
  await page.click("[aria-label='Project menu']")
  await page.getByRole("menuitem", { name: /New project/ }).click()
  await waitFor(page, `${ready} && (document.querySelector('.top .project-name')?.textContent ?? '') !== ${JSON.stringify(ownName)}`, 10_000).catch(() => -1)
  await settle()
  const fresh = await title()
  const freshUndo = String(await page.evaluate(undoText))
  const returned = await openFromList(ownName)
  const after = await counts(page)
  const oldUndo = String(await page.evaluate(undoText))
  gate(
    "a project switch drops the pen draft",
    `new "${fresh}" undo "${freshUndo}", back to ${returned.name}: ${kept.total} → ${after.total} shapes, undo "${oldUndo}"`,
    fresh !== ownName && returned.name === ownName && after.total === kept.total && freshUndo === "Undo" && oldUndo === "Undo"
  )
  await page.click("[aria-label='Project menu']")
  await page.getByRole("menuitem", { name: /All projects/ }).click()
  const titled = (name: string) =>
    `${dialogOpen} && Array.from(document.querySelectorAll('.projects-dialog .project-title')).some((node) => node.textContent === ${JSON.stringify(name)})`
  await waitFor(page, titled(ownName), 5000).catch(() => -1)
  await page.click(`[aria-label='Rename ${ownName}']`)
  await page.fill(`[aria-label='New name for ${ownName}']`, "live_name")
  await page.keyboard.press("Enter")
  const liveMs = await waitFor(page, titled("live_name"), 500).catch(() => -1)
  const top = await title()
  if (liveMs < 0) {
    await page.keyboard.press("Escape")
    await settle()
    await page.click("[aria-label='Project menu']")
    await page.getByRole("menuitem", { name: /All projects/ }).click()
    await waitFor(page, titled("live_name"), 5000).catch(() => -1)
  }
  await page.click("[aria-label='Rename live_name']")
  await page.fill("[aria-label='New name for live_name']", ownName)
  await page.keyboard.press("Enter")
  const restored = await waitFor(page, titled(ownName), 2000).catch(() => -1)
  gate(
    "rename the open project in the list",
    `row in ${liveMs < 0 ? "over 500" : liveMs.toFixed(0)} ms, top "${top}", back ${restored >= 0 ? ownName : "no"}`,
    liveMs >= 0 && top === "live_name" && restored >= 0
  )
  await page.fill("[aria-label='Search projects']", other)
  await settle()

  await page.click(`[aria-label='Rename ${other}']`)
  await page.fill(`[aria-label='New name for ${other}']`, "renamed_project")
  await page.keyboard.press("Enter")
  await page.fill("[aria-label='Search projects']", "")
  await waitFor(page, "Array.from(document.querySelectorAll('.projects-dialog .project-title')).some((node) => node.textContent === 'renamed_project')", 5000)
    .catch(() => -1)
  const renamed = await rows()
  gate("rename a closed project from the list", renamed.join(", "), renamed.includes("renamed_project") && !renamed.includes(other))

  await page.click("[aria-label='Delete renamed_project']")
  const asked = String(await page.evaluate("document.querySelector('.projects-dialog h2')?.textContent ?? ''"))
  await page.getByRole("button", { name: "Delete project" }).click()
  await waitFor(page, `(() => { const names = Array.from(document.querySelectorAll('.projects-dialog .project-title')).map((node) => node.textContent); return names.includes(${JSON.stringify(ownName)}) && !names.includes('renamed_project') })()`, 5000)
    .catch(() => -1)
  const left = await rows()
  gate("delete a project from the list", `asked "${asked}", left ${left.join(", ")}`, asked.includes("renamed_project") && left.includes(ownName) && !left.includes("renamed_project"))
  await page.keyboard.press("Escape")
  await settle()
  const closed = await page.evaluate("document.querySelector('.projects-dialog')?.open === false")

  await page.click("[aria-label='Project menu']")
  await page.getByRole("menuitem", { name: /Delete project/ }).click()
  await settle()
  const confirm = String(await page.evaluate("document.querySelector('.projects-dialog h2')?.textContent ?? ''"))
  const warned = String(await page.evaluate("document.querySelector('.projects-dialog .confirm-text')?.textContent ?? ''"))
  await page.getByRole("button", { name: "Delete project" }).click()
  await waitFor(page, `${ready} && (document.querySelector('.toast')?.textContent ?? '').includes('Deleted')`, 10_000).catch(() => -1)
  await settle()
  const next = await title()
  const editable = await page.evaluate("document.querySelector(\"[aria-label='Rectangle (R)']\")?.disabled === false")
  gate(
    "delete the open project and open another",
    `closed ${closed}, asked "${confirm}", warns ${warned.includes("cannot undo")}, now "${next}", editable ${editable}`,
    closed === true && confirm.includes(ownName) && warned.includes("cannot undo") && next !== "" && next !== "Opening…" && editable === true
  )
}

const turnTabGates = async (context: BrowserContext, page: Page, url: string) => {
  const ready = "document.querySelector('.bottom .counts') !== null && document.querySelector('.loading') === null"
  const settle = (tab: Page) => tab.waitForTimeout(150)
  const angleOf = async (tab: Page): Promise<number> => {
    await tab.locator(".stage").click({ position: { x: 20, y: 20 } })
    await tab.keyboard.press("Control+a")
    await settle(tab)
    return field(tab, "Rotation")
  }
  await page.bringToFront()
  const stage = (await page.locator(".stage").boundingBox())!
  await page.locator(".stage").click({ position: { x: 20, y: 20 } })
  await page.keyboard.press("Escape")
  if ((await counts(page)).total > 0) {
    await page.keyboard.press("Control+a")
    await page.keyboard.press("Delete")
  }
  await page.keyboard.press("r")
  await page.mouse.move(stage.x + 300, stage.y + 200)
  await page.mouse.down()
  await page.mouse.move(stage.x + 420, stage.y + 260, { steps: 6 })
  await page.mouse.up()
  await settle(page)
  await page.fill("[aria-label='Rotation']", "30")
  await page.keyboard.press("Enter")
  await settle(page)

  const reader = await context.newPage()
  reader.on("pageerror", (error) => console.log(`turn reader error: ${error.message}`))
  await reader.goto(url)
  await waitFor(reader, `${ready} && (document.querySelector('.top-center')?.textContent ?? '').includes('Take over')`, 30_000)
  const opened = await angleOf(reader)

  await page.bringToFront()
  await page.fill("[aria-label='Rotation']", "60")
  await page.keyboard.press("Enter")
  await reader.bringToFront()
  const followed = await waitFor(reader, "Number(document.querySelector(\"[aria-label='Rotation']\")?.value) === 60", 5000).catch(() => -1)

  await reader.reload()
  await waitFor(reader, `${ready} && (document.querySelector('.top-center')?.textContent ?? '').includes('Take over')`, 30_000)
  const reloaded = await angleOf(reader)
  await reader.close()
  gate(
    "rotation: a read-only tab follows a turn and keeps it after a reload",
    `opened ${opened}, followed ${followed < 0 ? "no" : `${followed.toFixed(0)} ms`}, reloaded ${reloaded}`,
    opened === 30 && followed >= 0 && reloaded === 60
  )

  await page.bringToFront()
  await page.locator(".stage").click({ position: { x: 20, y: 20 } })
  await page.keyboard.press("Control+a")
  await page.keyboard.press("Delete")
  await settle(page)
}

const clipboardGates = async (context: BrowserContext, page: Page, url: string) => {
  const ready = "document.querySelector('.bottom .counts') !== null && document.querySelector('.loading') === null"
  const names = (tab: Page) =>
    tab.evaluate("Array.from(document.querySelectorAll('.panel-left .row .row-name')).map((node) => node.textContent ?? '')") as Promise<Array<string>>
  const settle = (tab: Page) => tab.waitForTimeout(120)
  await page.bringToFront()
  const stage = (await page.locator(".stage").boundingBox())!
  await page.locator(".stage").click({ position: { x: 20, y: 20 } })
  await page.keyboard.press("Escape")
  if ((await counts(page)).total > 0) {
    await page.keyboard.press("Control+a")
    await page.keyboard.press("Delete")
  }
  await page.keyboard.press("r")
  await page.mouse.move(stage.x + 80, stage.y + 80)
  await page.mouse.down()
  await page.mouse.move(stage.x + 200, stage.y + 160, { steps: 6 })
  await page.mouse.up()
  await settle(page)
  const source = (await names(page))[0] ?? ""
  await page.keyboard.press("Control+c")
  await settle(page)
  const html = String(await page.evaluate(`navigator.clipboard.read().then(async (items) => {
    const item = items.find((entry) => entry.types.includes("text/html"))
    return item === undefined ? "" : await (await item.getType("text/html")).text()
  }, () => "")`))

  const other = await context.newPage()
  other.on("pageerror", (error) => console.log(`second tab error: ${error.message}`))
  await other.goto(url)
  await waitFor(other, ready, 30_000)
  await other.click("[aria-label='Project menu']")
  await other.getByRole("menuitem", { name: /New project/ }).click()
  await waitFor(other, `${ready} && (${countsText}).startsWith("0 ") && document.querySelector("[aria-label='Rectangle (R)']")?.disabled === false`, 30_000)
  const fresh = String(await other.evaluate("document.querySelector('.top .project-name')?.textContent ?? ''"))
  gate("a new project gets a numbered name", fresh, /^Untitled \d+$/.test(fresh))
  const box = (await other.locator(".stage").boundingBox())!
  await other.locator(".stage").click({ position: { x: 20, y: 20 } })
  await other.keyboard.press("Control+v")
  await waitFor(other, `(${countsText}).startsWith("1 ")`, 5000).catch(() => -1)
  await other.keyboard.press("Control+v")
  await waitFor(other, `(${countsText}).startsWith("2 ")`, 5000).catch(() => -1)
  const pasted = await names(other)
  const after = await counts(other)
  gate(
    "paste in another tab with fresh names",
    `html ${html.includes("data-mappd-clip")}, ${source} to ${pasted.join(", ")}, ${after.selected} selected`,
    html.includes("data-mappd-clip") && after.total === 2 && after.selected === 1 && new Set(pasted).size === 2 && pasted.every((name) => name !== "")
  )

  await other.mouse.click(box.x + 300, box.y + 300, { button: "right" })
  await other.getByRole("menuitem", { name: /^Paste/ }).click()
  await waitFor(other, `(${countsText}).startsWith("3 ")`, 5000).catch(() => -1)
  gate("canvas menu pastes from the system clipboard", String((await counts(other)).total), (await counts(other)).total === 3)

  const lines = "first line\nsecond line"
  await other.evaluate(`navigator.clipboard.writeText(${JSON.stringify(lines)})`)
  await other.mouse.move(box.x + 400, box.y + 200)
  await settle(other)
  await other.keyboard.press("Control+v")
  await waitFor(other, `(${countsText}).startsWith("4 ")`, 5000).catch(() => -1)
  const textCounts = await counts(other)
  await other.keyboard.press("Enter")
  await settle(other)
  const typed = String(await other.evaluate("document.querySelector('.stage-text')?.value ?? ''"))
  await other.keyboard.press("Escape")
  await settle(other)
  gate(
    "plain text pastes as a selected text shape",
    `${textCounts.total} shapes, ${textCounts.selected} selected, text ${JSON.stringify(typed)}`,
    textCounts.total === 4 && textCounts.selected === 1 && typed === lines
  )

  await other.evaluate("navigator.clipboard.writeText('')")
  await other.mouse.click(box.x + 500, box.y + 400, { button: "right" })
  const enabled = await other.getByRole("menuitem", { name: /^Paste/ }).isEnabled()
  await other.getByRole("menuitem", { name: /^Paste/ }).click()
  const toast = await waitFor(other, "(document.querySelector('.toast')?.textContent ?? '').includes('Nothing to paste')", 3000).then(() => true, () => false)
  gate("empty paste says so", `enabled ${enabled}, toast ${toast}`, enabled && toast && (await counts(other)).total === 4)

  await other.keyboard.press("Escape")
  await other.locator(".stage").click({ position: { x: 20, y: 20 } })
  await other.keyboard.press("Control+a")
  await settle(other)
  const good = String(await other.evaluate(`(() => {
    const dt = new DataTransfer()
    document.dispatchEvent(new ClipboardEvent("copy", { clipboardData: dt, bubbles: true, cancelable: true }))
    return dt.getData("application/x-mappd+json")
  })()`))
  await other.keyboard.press("Escape")
  await settle(other)
  const badPaste = async (change: string, expect: string) => {
    await other.evaluate(`(() => {
      const value = JSON.parse(${JSON.stringify(good)})
      ${change}
      const dt = new DataTransfer()
      dt.setData("application/x-mappd+json", JSON.stringify(value))
      dt.setData("text/plain", "path_1")
      document.dispatchEvent(new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true }))
    })()`)
    const shown = await waitFor(other, `(document.querySelector('.toast')?.textContent ?? '').includes(${JSON.stringify(expect)})`, 3000).then(() => true, () => false)
    const text = String(await other.evaluate("document.querySelector('.toast')?.textContent ?? ''"))
    return { shown, text, total: (await counts(other)).total }
  }
  const broken = await badPaste("value.elements[0].x = 'ten'", "could not be read")
  const newer = await badPaste("value.version = 4", "newer version")
  gate(
    "a clip that does not decode never pastes its names",
    `clip ${good.length > 0}, broken "${broken.text}" ${broken.total}, newer "${newer.text}" ${newer.total}`,
    good.length > 0 && broken.shown && newer.shown && broken.total === 4 && newer.total === 4 &&
      !broken.text.includes("path_1")
  )

  await other.locator(".stage").click({ position: { x: 20, y: 20 } })
  await other.keyboard.press("Escape")
  await other.mouse.move(box.x + 300, box.y + 300)
  await settle(other)
  const still = await cursorAt(other)
  await other.mouse.wheel(0, 200)
  await other.waitForTimeout(250)
  const wheeled = await cursorAt(other)
  await other.evaluate("navigator.clipboard.writeText('Hi')")
  await other.keyboard.press("Control+v")
  await settle(other)
  const hi = { x: await field(other, "X position"), y: await field(other, "Y position"), w: await field(other, "Width"), h: await field(other, "Height") }
  const hiCentre = { x: hi.x + hi.w / 2, y: hi.y + hi.h / 2 }
  gate(
    "pointer follows a wheel pan",
    `${still.x},${still.y} to ${wheeled.x},${wheeled.y}; text centre ${hiCentre.x},${hiCentre.y}`,
    wheeled.y > still.y + 100 && Math.abs(wheeled.x - still.x) <= 1 && Math.abs(hiCentre.x - wheeled.x) <= 2 && Math.abs(hiCentre.y - wheeled.y) <= 2
  )
  await other.keyboard.press("Delete")
  await other.evaluate("navigator.clipboard.writeText('line of text\\n'.repeat(5000))")
  const longStart = performance.now()
  await other.keyboard.press("Control+v")
  const cutToast = await waitFor(other, "(document.querySelector('.toast')?.textContent ?? '').includes('first 50,000')", 5000).then(() => true, () => false)
  const longMs = performance.now() - longStart
  await settle(other)
  const top = { x: await field(other, "X position"), y: await field(other, "Y position") }
  gate(
    "huge text paste is cut and starts at the pointer, on the canvas",
    `toast ${cutToast}, top-left ${top.x},${top.y} at pointer ${wheeled.x},${wheeled.y}, ${longMs.toFixed(0)} ms`,
    cutToast && Math.abs(top.x - wheeled.x) <= 1 && top.y >= 0 && top.y <= wheeled.y
  )
  await other.keyboard.press("Delete")
  await settle(other)

  await other.locator(".stage").click({ position: { x: 20, y: 20 } })
  await other.keyboard.press("Escape")
  await other.keyboard.press("=")
  await other.keyboard.press("=")
  await other.keyboard.down("Space")
  await other.mouse.move(box.x + 300, box.y + 300)
  await other.mouse.down()
  await other.mouse.move(box.x + 240, box.y + 270, { steps: 5 })
  await other.mouse.up()
  await other.keyboard.up("Space")
  await other.mouse.move(box.x + 350, box.y + 350)
  await settle(other)
  const zoomText = () => other.evaluate("document.querySelector('.zoom-value')?.textContent ?? ''") as Promise<string>
  const kept = { zoom: await zoomText(), at: await cursorAt(other) }
  await other.waitForTimeout(700)
  await other.reload()
  await waitFor(other, ready, 30_000)
  await other.waitForTimeout(300)
  await other.mouse.move(box.x + 351, box.y + 351)
  await other.mouse.move(box.x + 350, box.y + 350)
  await settle(other)
  const back = { zoom: await zoomText(), at: await cursorAt(other) }
  gate(
    "camera comes back after a reload",
    `${kept.zoom} at ${kept.at.x},${kept.at.y} then ${back.zoom} at ${back.at.x},${back.at.y}`,
    kept.zoom !== "" && back.zoom === kept.zoom && Math.abs(back.at.x - kept.at.x) <= 1 && Math.abs(back.at.y - kept.at.y) <= 1
  )
  await other.close()
  await page.bringToFront()
}

const tipBox = (page: Page) =>
  page.evaluate<{ text: string; open: boolean; inside: boolean; side: string; opacity: string } | null>(`(() => {
    const tip = document.querySelector(".tip")
    if (tip === null || getComputedStyle(tip).visibility !== "visible") return null
    const r = tip.getBoundingClientRect()
    return {
      text: tip.textContent ?? "",
      open: tip.matches(":popover-open"),
      inside: r.left >= 0 && r.top >= 0 && r.right <= innerWidth && r.bottom <= innerHeight,
      side: tip.dataset.side ?? "",
      opacity: getComputedStyle(tip).opacity
    }
  })()`)

const panelGates = async (page: Page) => {
  const settle = () => page.waitForTimeout(200)
  const font = await page.evaluate<string>("getComputedStyle(document.querySelector('.panel-left .row-name')).fontFamily")
  const sans = await page.evaluate<string>("getComputedStyle(document.querySelector('.panel-left')).getPropertyValue('--sans')")
  const first = (list: string) => list.split(",")[0]!.trim().replace(/^["']|["']$/g, "")
  gate("layer names use the sans font", font, sans !== "" && first(font) === first(sans))

  await page.mouse.move(640, 400)
  await page.locator(".filters .chip[aria-label^='Rectangle']").hover({ force: true })
  await page.waitForTimeout(700)
  const chip = await tipBox(page)
  await page.locator(".rail button").last().hover()
  await page.waitForTimeout(700)
  const rail = await tipBox(page)
  await page.mouse.move(640, 400)
  await settle()
  const gone = await tipBox(page)
  gate(
    "tooltips sit in the top layer, inside the window, at full strength",
    `chip "${chip?.text}" ${chip?.open} ${chip?.inside} ${chip?.opacity}, rail ${rail?.side} ${rail?.inside}, after leave ${gone === null ? "hidden" : "shown"}`,
    chip !== null && chip.open && chip.inside && chip.opacity === "1" && rail !== null && rail.open && rail.inside && gone === null
  )

  await page.locator(".panel-left .row-main").first().click()
  await settle()
  const rows = page.locator(".panel-left li.row")
  const last = (await rows.nth((await rows.count()) - 1).boundingBox())!
  const total = (await counts(page)).total
  await page.mouse.click(last.x + 60, last.y + last.height / 2, { button: "right" })
  await settle()
  const menu: { open: boolean; inside: boolean; focus: string; selected: number } | null = await page.evaluate(`(() => {
    const m = document.querySelector(".row-menu")
    if (m === null) return null
    const r = m.getBoundingClientRect()
    return {
      open: m.matches(":popover-open"),
      inside: r.left >= 0 && r.top >= 0 && r.right <= innerWidth && r.bottom <= innerHeight,
      focus: document.activeElement?.textContent ?? "",
      selected: 0
    }
  })()`)
  if (menu !== null) menu.selected = (await counts(page)).selected
  await page.keyboard.press("Escape")
  await settle()
  const closed = await page.evaluate<boolean>("document.querySelector('.row-menu') === null")
  const back = await page.evaluate<string>("document.activeElement?.className ?? ''")
  gate(
    "a right-click opens the layer menu inside the window and selects only that row",
    menu === null ? "no menu" : `open ${menu.open}, inside ${menu.inside}, focus "${menu.focus}", ${menu.selected} selected, Esc closed ${closed}, focus ${back}`,
    menu !== null && menu.open && menu.inside && menu.focus.startsWith("Focus on canvas") && menu.selected === 1 && closed && back.includes("row-main")
  )

  await page.keyboard.press("Shift+F10")
  await settle()
  const keyed = await page.evaluate<boolean>("document.querySelector('.row-menu') !== null")
  await page.getByRole("menuitem", { name: /^Delete/ }).click()
  await settle()
  const left = (await counts(page)).total
  gate("Shift+F10 opens the menu and Delete removes the row", `menu ${keyed}, ${total} to ${left}`, keyed && left === total - 1)
  await page.keyboard.press("Control+z")
  await settle()

  await page.locator(".panel-left .row-main").first().dblclick()
  await settle()
  await page.keyboard.type("bad name")
  await page.waitForTimeout(600)
  const warn = await tipBox(page)
  await page.keyboard.press("Control+a")
  await page.keyboard.type("gate_1")
  await page.keyboard.press("Enter")
  await settle()
  const named = (await listNames(page)).includes("gate_1")
  await page.keyboard.press("Control+z")
  await settle()
  const undone = !(await listNames(page)).includes("gate_1")
  gate(
    "double-click renames a layer with a live name check, and undo restores it",
    `tip "${warn?.text}", renamed ${named}, undo ${undone}`,
    warn !== null && warn.text.includes("spaces") && named && undone
  )

  const second = (await rows.nth(1).boundingBox())!
  await page.mouse.click(second.x + 60, second.y + second.height / 2, { button: "right" })
  await settle()
  await page.keyboard.press("Escape")
  await settle()
  const ring = await page.evaluate<boolean>("document.querySelector('.panel-left .row-main:focus-visible') !== null")
  const focused = await page.evaluate<string>("document.activeElement?.className ?? ''")
  gate("Escape on a mouse-opened layer menu shows no focus ring", `focus ${focused}, ring ${ring}`, focused.includes("row-main") && !ring)

  await clearStage(page)
  const area = (await page.locator(".stage").boundingBox())!
  await page.keyboard.press("r")
  await page.mouse.move(area.x + 200, area.y + 200)
  await page.mouse.down()
  await page.mouse.move(area.x + 260, area.y + 260, { steps: 3 })
  await page.mouse.up()
  await settle()
  const eye = page.locator(".panel-left li.row").first().locator(".row-tool[aria-label^='Hide ']")
  await eye.hover({ force: true })
  await page.waitForTimeout(700)
  const shownTip = await tipBox(page)
  await page.keyboard.press("Delete")
  await settle()
  const stuck = await tipBox(page)
  gate(
    "a tooltip hides when its control goes away",
    `before "${shownTip?.text}", after delete ${stuck === null ? "hidden" : `"${stuck.text}"`}`,
    shownTip !== null && stuck === null
  )
}

const textEdgeGates = async (page: Page) => {
  const settle = () => page.waitForTimeout(200)
  await clearStage(page)
  await page.click("[aria-label='Zoom to fit']")
  await settle()
  const stage = (await page.locator(".stage").boundingBox())!
  await page.mouse.move(stage.x + 100, stage.y + 300)
  await settle()
  const a = await cursorAt(page)
  await page.mouse.move(stage.x + 500, stage.y + 300)
  await settle()
  const b = await cursorAt(page)
  const k = 400 / (b.x - a.x)
  const screen = (x: number, y: number) => ({ x: stage.x + 100 + (x - a.x) * k, y: stage.y + 300 + (y - a.y) * k })
  const natural = `(() => {
    const t = document.querySelector(".stage-text")
    const h = t.style.height
    t.style.height = "0px"
    const n = t.scrollHeight
    t.style.height = h
    return { natural: n, set: parseFloat(h), right: t.getBoundingClientRect().right }
  })()`
  type Box = { natural: number; set: number; right: number }
  await page.keyboard.press("t")
  const start = screen(1650, 300)
  await page.mouse.click(start.x, start.y)
  await settle()
  let drift = 0
  let right = 0
  for (const word of "this text runs into the right edge of the canvas at all times".split(" ")) {
    await page.keyboard.type(`${word} `)
    const step = await page.evaluate<Box>(natural)
    drift = Math.max(drift, Math.abs(step.natural - step.set))
    right = Math.max(right, step.right)
  }
  const typed = await page.evaluate<Box>(natural)
  await page.keyboard.press("Escape")
  await settle()
  await page.keyboard.press("v")
  const height = await field(page, "Height")
  const x = await field(page, "X position")
  const width = await field(page, "Width")
  const edge = screen(1920, 0).x
  const reopen = screen(x + 10, (await field(page, "Y position")) + 10)
  await page.mouse.dblclick(reopen.x, reopen.y)
  await settle()
  const again = await page.evaluate<Box>(natural)
  await page.keyboard.press("Escape")
  await settle()
  gate(
    "the text editor wraps like the canvas and stays inside it",
    `worst line gap ${drift}px, editor right ${right.toFixed(1)} vs edge ${edge.toFixed(1)}, saved ${x} + ${width} high ${height} vs editor ${(typed.set / k).toFixed(1)}`,
    drift < 1 && right <= edge + 1 && x + width <= 1920 && Math.abs(height * k - typed.set) < 1
  )
  gate(
    "a reopened text fits its editor box",
    `box ${again.set}px for ${again.natural}px of text, saved ${(height * k).toFixed(1)}px`,
    Math.abs(again.set - again.natural) < 1 && Math.abs(again.set - height * k) < 1
  )
  await clearStage(page)
}

const rowCount = (page: Page): Promise<number> =>
  page.evaluate<number>("Number(document.querySelector('.names-grid')?.getAttribute('aria-rowcount') ?? 0) - 1")

const namesGates = async (page: Page) => {
  const settle = () => page.waitForTimeout(200)
  await page.locator(".stage").click({ position: { x: 20, y: 20 } })
  await page.keyboard.press("n")
  const opened = await waitFor(
    page,
    "document.querySelector('#tab-names')?.getAttribute('aria-selected') === 'true' && document.activeElement?.classList.contains('names-grid') === true",
    3000
  ).then(() => true, () => false)
  const inert = await page.evaluate<boolean>("document.querySelector('#canvas-panel')?.hasAttribute('inert') === true")
  gate("N opens Names with the grid focused", `open ${opened}, canvas inert ${inert}`, opened && inert)

  const before = await rowCount(page)
  await page.getByRole("button", { name: "Row", exact: true }).click()
  await waitFor(page, `Number(document.querySelector('.names-grid')?.getAttribute('aria-rowcount') ?? 0) - 1 === ${before + 1}`, 3000)
  await page.locator(".names-cell.active").click()
  await page.keyboard.press("n")
  await waitFor(page, "document.activeElement?.classList.contains('names-input') === true", 3000)
  await page.keyboard.type("ames_probe")
  await page.keyboard.press("Enter")
  await settle()
  const typed = await page.evaluate<string>("Array.from(document.querySelectorAll('.names-row.missing .names-cell.key')).map((cell) => cell.textContent).join(',')")
  const refocused = await page.evaluate<boolean>("document.activeElement?.classList.contains('names-grid') === true")
  gate("a typed key makes a missing row and gives focus back", `${typed}, grid focus ${refocused}`, typed.includes("names_probe") && refocused)

  await page.keyboard.press("ArrowUp")
  await page.keyboard.press("Control+c")
  await settle()
  const copied = await page.evaluate<string>("navigator.clipboard.readText()")
  await page.evaluate(`navigator.clipboard.writeText(${JSON.stringify("paste_a\tx\npaste_b\ty")})`)
  await page.keyboard.press("Control+ArrowDown")
  await page.keyboard.press("Home")
  await page.keyboard.press("Control+v")
  await settle()
  const pasted = await page.evaluate<string>("Array.from(document.querySelectorAll('.names-row .names-cell')).map((cell) => cell.textContent).join(',')")
  const grown = await rowCount(page)
  gate(
    "copy and paste in the name grid",
    `copied "${copied}", rows ${before} to ${grown}`,
    copied === "names_probe" && pasted.includes("paste_a,x") && pasted.includes("paste_b,y") && grown >= before + 1
  )

  for (let i = 0; i < 3; i++) await page.keyboard.press("Control+z")
  await settle()
  const undone = await rowCount(page)
  gate("undo walks the grid back", `${undone} rows, was ${before}`, undone === before)

  await page.getByRole("button", { name: "Import", exact: true }).click()
  await page.evaluate(`navigator.clipboard.writeText(${JSON.stringify("Code,Floor\nimport_a,1\nimport_b,2")})`)
  await page.getByLabel("Paste rows").focus()
  await page.keyboard.press("Control+v")
  const apply = page.locator("dialog.import-dialog .confirm-actions button.solid")
  await apply.waitFor({ state: "visible", timeout: 5000 }).catch(() => 0)
  await apply.click()
  await waitFor(page, "document.querySelector('dialog.import-dialog') === null", 5000).catch(() => 0)
  await settle()
  const imported = await rowCount(page)
  const headers = await page.evaluate<string>("Array.from(document.querySelectorAll('.names-header .names-head-text')).map((cell) => cell.textContent).join(',')")
  const mapping = page.waitForEvent("download", { timeout: 5000 }).then((download) => download.path(), () => null)
  await page.getByRole("button", { name: "Download mapping" }).click()
  const file = await mapping
  const bytes = file === null ? new Uint8Array() : readFileSync(file)
  const firstLine = new TextDecoder().decode(bytes).split("\r\n")[0] ?? ""
  const bom = bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf
  await page.locator(".names-grid").focus()
  await page.keyboard.press("Control+z")
  await settle()
  const reverted = await rowCount(page)
  gate(
    "pasted rows import in one undo step",
    `rows ${before} to ${imported} and back to ${reverted}, headers ${headers}`,
    imported === before + 2 && headers.includes("Floor") && reverted === before
  )

  gate("Download mapping writes a CSV", `BOM ${bom}, header "${firstLine.replace("﻿", "")}"`, bom && firstLine.endsWith(",Status,Elements"))

  await page.getByRole("tab", { name: "Canvas" }).click()
  await settle()
  const back = await page.evaluate<boolean>("document.querySelector('.names-panel') === null && document.querySelector('#canvas-panel')?.hasAttribute('inert') === false")
  gate("the Canvas tab brings the canvas back", back ? "canvas shown" : "names still shown", back)
}

const appGates = async (browser: Browser, port: number) => {
  const context = await browser.newContext({
    viewport: { width: 1280, height: 800 },
    deviceScaleFactor: 1,
    permissions: ["clipboard-read", "clipboard-write"]
  })
  const page = await context.newPage()
  page.on("pageerror", (error) => console.log(`app page error: ${error.message}`))
  const url = `http://127.0.0.1:${port}/`
  await page.goto(url)
  await waitFor(page, "document.querySelector('.bottom .counts') !== null && document.querySelector('.loading') === null", 30_000)

  await page.setViewportSize({ width: 1000, height: 600 })
  const small = await page.evaluate("getComputedStyle(document.querySelector('.too-small')).display !== 'none'")
  await page.setViewportSize({ width: 1280, height: 800 })
  const large = await page.evaluate("getComputedStyle(document.querySelector('.too-small')).display === 'none'")
  gate("size notice below 1100 × 660", small && large ? "shown below, hidden above" : `small ${small}, large ${large}`, small === true && large === true)

  const before = await page.evaluate("document.documentElement.dataset.theme ?? ''")
  await page.click("[aria-label='Color scheme']")
  await page.getByRole("menuitemradio", { name: before === "dark" ? "Light" : "Dark" }).click()
  await waitFor(page, `(document.documentElement.dataset.theme ?? '') !== ${JSON.stringify(before)}`, 2000).catch(() => 0)
  const flipped = await page.evaluate("document.documentElement.dataset.theme ?? ''")
  await page.reload()
  await waitFor(page, "document.querySelector('.bottom .counts') !== null && document.querySelector('.loading') === null", 30_000)
  const kept = await page.evaluate("document.documentElement.dataset.theme ?? ''")
  gate("theme switch and keep", `${before || "system"} to ${flipped}, after reload ${kept}`, flipped !== before && kept === flipped)

  await page.locator(".stage").click({ position: { x: 20, y: 20 } })
  await page.keyboard.press("r")
  const rect = await page.getAttribute("[aria-label='Rectangle (R)']", "aria-pressed")
  await page.keyboard.press("Escape")
  const back = await page.getAttribute("[aria-label='Select (V)']", "aria-pressed")
  await page.keyboard.press("Shift+?")
  const helpOpen = await page.evaluate("document.querySelector('dialog.help-dialog')?.open === true")
  await page.keyboard.press("Escape")
  await page.waitForTimeout(100)
  const helpClosed = await page.evaluate("document.querySelector('dialog.help-dialog')?.open === false")
  gate("keymap tools and help", `rect ${rect}, select ${back}, help ${helpOpen}/${helpClosed}`, rect === "true" && back === "true" && helpOpen === true && helpClosed === true)

  const audit = await page.evaluate<Audit>(`(() => {
    const named = (element) => {
      const label = element.getAttribute("aria-label") ?? ""
      const by = element.getAttribute("aria-labelledby")
      const text = (element.textContent ?? "").trim()
      const wrapped = element.closest("label") !== null && (element.closest("label").getAttribute("title") ?? "") !== ""
      return label.trim() !== "" || (by !== null && document.getElementById(by) !== null) || text !== "" || wrapped
    }
    const controls = Array.from(document.querySelectorAll("button, input, textarea, select, [role='button']"))
    const unnamed = controls.filter((element) => !named(element)).map((element) => element.outerHTML.slice(0, 80))
    const ids = Array.from(document.querySelectorAll("[id]")).map((element) => element.id)
    const duplicates = ids.filter((id, index) => ids.indexOf(id) !== index)
    const svgs = Array.from(document.querySelectorAll("svg")).filter((svg) =>
      svg.getAttribute("aria-hidden") !== "true" && svg.closest("[aria-hidden='true']") === null && svg.getAttribute("role") !== "img" &&
      svg.closest(".stage") === null
    ).length
    const landmarks = ["header", "nav", "main", "footer", "aside"].filter((tag) => document.querySelector(tag) === null)
    return { unnamed, duplicates, svgs, landmarks, controls: controls.length }
  })()`)
  gate("a11y named controls", `${audit.unnamed.length} of ${audit.controls} unnamed ${audit.unnamed.join(" ")}`, audit.unnamed.length === 0)
  gate("a11y unique ids", `${audit.duplicates.length} duplicates`, audit.duplicates.length === 0)
  gate("a11y decorative icons hidden", `${audit.svgs} exposed`, audit.svgs === 0)
  gate("a11y landmarks", audit.landmarks.length === 0 ? "all present" : `missing ${audit.landmarks.join(", ")}`, audit.landmarks.length === 0)

  const cdp = await context.newCDPSession(page)
  await page.mouse.move(1, 1)
  await page.waitForTimeout(1000)
  await cdp.send("Performance.enable")
  const taskTime = async () =>
    ((await cdp.send("Performance.getMetrics")).metrics.find((metric) => metric.name === "TaskDuration")?.value ?? 0) * 1000
  const busyFrom = await taskTime()
  await page.waitForTimeout(2000)
  const busy = (await taskTime()) - busyFrom
  gate("idle app main thread over 2 s", busy, busy <= 100)

  const backing = "(() => { const c = document.querySelector('.stage canvas'); return c.width / c.getBoundingClientRect().width })()"
  await cdp.send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 800, deviceScaleFactor: 2, mobile: false })
  await page.mouse.move(640, 400)
  await page.mouse.move(650, 410)
  await page.waitForTimeout(200)
  const sharp = Number(await page.evaluate(backing))
  await cdp.send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false })
  await page.mouse.move(640, 400)
  await page.waitForTimeout(200)
  const plain = Number(await page.evaluate(backing))
  await cdp.send("Emulation.clearDeviceMetricsOverride")
  await page.waitForTimeout(100)
  gate("canvas follows a DPR change", `${sharp.toFixed(2)}× then ${plain.toFixed(2)}×`, Math.abs(sharp - 2) < 0.01 && Math.abs(plain - 1) < 0.01)

  await interactionGates(page)
  await turnTabGates(context, page, url)
  await clipboardGates(context, page, url)
  await raceGates(page)
  await releaseGates(page)
  await listDragGates(page)
  await namesGates(page)
  await panelGates(page)
  await textEdgeGates(page)
  await projectGates(page)

  await page.click("[aria-label='Project menu']")
  const demoStart = performance.now()
  await page.getByRole("menuitem", { name: /New 50k demo/ }).click()
  await waitFor(page, `(${countsText}).startsWith("50,000")`, 60_000)
  const demoMs = performance.now() - demoStart
  gate(`${count >= 50_000 ? "50k" : count} demo create, save and panels`, demoMs, demoMs <= 4000)
  const rows = await waitFor(page, "document.querySelectorAll('.panel-left .row .row-name').length > 5")
  gate("element list rows at 50k", rows, rows <= 500)

  const viewport = page.locator(".panel-left .list-viewport")
  const view = (await viewport.boundingBox())!
  const firstName = (await listNames(page))[0]
  let scrolled = 0
  await dragRow(page, 0, { x: view.x + 60, y: view.y + view.height - 4 }, async () => {
    await page.waitForTimeout(800)
    scrolled = Number(await page.evaluate("document.querySelector('.panel-left .list-viewport').scrollTop"))
    await page.mouse.move(view.x + 60, view.y + view.height / 2, { steps: 3 })
  })
  const dropStart = performance.now()
  const name = JSON.stringify(firstName)
  await waitFor(page, `Array.from(document.querySelectorAll(".panel-left li.row")).some((row) => Number(row.dataset.index) > 0 && row.querySelector(".row-name")?.textContent === ${name})`)
  const dropMs = performance.now() - dropStart
  gate("list drag scrolls by itself and drops at 50k", `${scrolled}px, ${dropMs.toFixed(0)} ms`, scrolled > 200 && dropMs <= 1000)
  await page.keyboard.press("Control+z")
  await waitFor(page, `(() => { const view = document.querySelector(".panel-left .list-viewport"); view.scrollTop = 0; return view.querySelector("li.row[data-index='0'] .row-name")?.textContent === ${name} })()`)

  const searchStart = performance.now()
  await page.fill("[aria-label='Search element names']", "rect_4999")
  await waitFor(page, "(() => { const names = Array.from(document.querySelectorAll('.panel-left .row .row-name')).map((n) => n.textContent ?? ''); return names.length > 0 && names.every((n) => n.includes('rect_4999')) })()")
  gate("list search at 50k", performance.now() - searchStart, performance.now() - searchStart <= 500)
  await page.fill("[aria-label='Search element names']", "")

  await page.locator(".stage").click({ position: { x: 20, y: 20 } })
  const selectStart = performance.now()
  await page.keyboard.press("Control+a")
  await waitFor(page, `(${countsText}).includes("50,000 selected") && (document.querySelector('.panel-right')?.textContent ?? '').includes("50,000 selected")`)
  const selectMs = performance.now() - selectStart
  gate("select all reaches every panel at 50k", selectMs, selectMs <= 500)
  const layout = await page.evaluate("['X position', 'Y position', 'Width', 'Height'].map((label) => document.querySelector(`.panel-right input[aria-label='${label}']`)?.value ?? '')")
  gate("right panel layout at 50k", (layout as Array<string>).join(", "), (layout as Array<string>).every((value) => value !== ""))
  await page.keyboard.press("Escape")

  const namesStart = performance.now()
  await page.keyboard.press("n")
  await waitFor(page, "document.querySelector('.names-grid') !== null && /[1-9]/.test(document.querySelector('.names-tools .chip.unbound .n')?.textContent ?? '')")
  const namesMs = performance.now() - namesStart
  gate("Names opens at 50k", namesMs, namesMs <= 500)
  await page.locator(".names-tools .chip.unbound").click()
  await waitFor(page, "document.querySelector('.names-side') !== null")
  const addStart = performance.now()
  await page.getByRole("button", { name: "Add as rows" }).click()
  await waitFor(page, "Number(document.querySelector('.names-grid')?.getAttribute('aria-rowcount') ?? 0) > 1000 && document.querySelector('.names-row .names-cell') !== null", 30_000)
  const addMs = performance.now() - addStart
  const added = await rowCount(page)
  gate("add 50k elements as rows", `${added} rows, ${addMs.toFixed(0)} ms`, addMs <= 1500)
  const sortStart = performance.now()
  await page.locator(".names-header .names-sort").first().click()
  await waitFor(page, "document.querySelector('.names-head-cell.key')?.getAttribute('aria-sort') === 'ascending' && document.querySelector('.names-row:not(.skeleton) .names-cell') !== null")
  const sortMs = performance.now() - sortStart
  gate("sort the name grid at 50k", sortMs, sortMs <= 500)
  await page.locator(".names-grid").focus()
  await page.keyboard.press("Control+z")
  await waitFor(page, "Number(document.querySelector('.names-grid')?.getAttribute('aria-rowcount') ?? 0) < 1000", 10_000)
  await page.getByRole("tab", { name: "Canvas" }).click()
  await waitFor(page, "document.querySelector('.names-panel') === null")

  const reader = await context.newPage()
  reader.on("pageerror", (error) => console.log(`reader page error: ${error.message}`))
  await reader.goto(url)
  const readerOpen = await waitFor(reader, "(document.querySelector('.top-center')?.textContent ?? '').includes('Take over')", 30_000)
  gate("second tab opens read-only", readerOpen, true)

  await page.bringToFront()
  await page.locator(".stage").click({ position: { x: 20, y: 20 } })
  await page.keyboard.press("Control+a")
  await waitFor(page, `(${countsText}).includes("50,000 selected")`)
  const followStart = performance.now()
  await page.keyboard.press("Delete")
  await waitFor(reader, `(${countsText}).startsWith("0 ")`, 30_000)
  const followMs = performance.now() - followStart
  gate("reader follows a 50k delete", followMs, followMs <= 3000)

  await reader.bringToFront()
  const takeStart = performance.now()
  await reader.getByRole("button", { name: "Take over" }).click()
  await waitFor(page, "(document.querySelector('.top-center')?.textContent ?? '').includes('Editing moved')", 10_000)
  await waitFor(reader, "document.querySelector(\"[aria-label='Rectangle (R)']\")?.disabled === false", 10_000)
  const takeMs = performance.now() - takeStart
  gate("take over hands editing to the reader", takeMs, takeMs <= 3000)
  await context.close()
}

const main = async () => {
  const server = await createServer({ server: { port: 0, host: "127.0.0.1" }, logLevel: "error" })
  await server.listen()
  const address = server.httpServer!.address()
  const port = typeof address === "object" && address !== null ? address.port : 5173
  const browser = await chromium.launch({
    ...(shell === undefined ? {} : { executablePath: shell }),
    args: ["--enable-unsafe-swiftshader", "--disable-renderer-backgrounding"]
  })
  try {
    if (process.env.GATE_PERF !== "0" && process.env.GATE_PERF !== "points") await perfGates(browser, port)
    if (process.env.GATE_PERF !== "0") await pointPerfGates(browser, port)
    if (process.env.GATE_RENDER !== "0") await renderGates(browser, port)
    if (process.env.GATE_APP !== "0") await appGates(browser, port)
    if (process.env.GATE_TRANSFER !== "0") await transferGates(browser, port)
  } finally {
    await browser.close()
    await server.close()
  }
  const failed = results.filter((result) => !result.pass)
  console.log(`${results.length - failed.length}/${results.length} gates pass`)
  process.exitCode = failed.length === 0 ? 0 : 1
}

const smallDoc = `(() => {
  const base = (i, name) => ({ id: "e" + i, name, orderKey: "a" + i, locked: false, visible: true })
  return [
    { ...base(0, "rect_1"), type: "rect", x: 60, y: 60, width: 300, height: 180, fill: "#c2410c", stroke: "none", strokeWidth: 1, bindable: true },
    { ...base(1, "rect_2"), type: "rect", x: 500, y: 300, width: 90, height: 80, fill: "#2255ee", stroke: "none", strokeWidth: 1, bindable: true },
    { ...base(2, "circle_1"), type: "circle", cx: 900, cy: 600, r: 80, fill: "#6b4f4f", stroke: "none", strokeWidth: 1, bindable: true },
    { ...base(3, "rect_3"), type: "rect", x: 1200, y: 200, width: 140, height: 90, fill: "#00aa77", stroke: "none", strokeWidth: 1, bindable: true },
    { ...base(4, "rect_4"), type: "rect", x: 1400, y: 700, width: 200, height: 150, fill: "#9b59b6", stroke: "none", strokeWidth: 1, bindable: true },
    { ...base(5, "rect_5"), type: "rect", x: 1000, y: 100, width: 60, height: 60, fill: "#e5c07b", stroke: "none", strokeWidth: 1, bindable: true },
    { ...base(6, "text_1"), type: "text", x: 1100, y: 450, width: 300, height: 40, text: "Hello world", fontSize: 32, fill: "#222222", bindable: false }
  ]
})()`

const frame = (page: Page) => call(page, "new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))")

const inkOf = (page: Page, box: { x0: number; y0: number; x1: number; y1: number }, color: string) =>
  call<number>(page, `(() => {
    const s = gates.stage(); const c = s.canvas; const r = c.getBoundingClientRect(); const d = c.width / r.width
    const x0 = Math.max(0, Math.round((${box.x0} - r.left) * d)), y0 = Math.max(0, Math.round((${box.y0} - r.top) * d))
    const x1 = Math.min(c.width, Math.round((${box.x1} - r.left) * d)), y1 = Math.min(c.height, Math.round((${box.y1} - r.top) * d))
    if (x1 <= x0 || y1 <= y0) return 0
    const data = c.getContext("2d").getImageData(x0, y0, x1 - x0, y1 - y0).data
    const want = [${parseInt(color.slice(1, 3), 16)}, ${parseInt(color.slice(3, 5), 16)}, ${parseInt(color.slice(5, 7), 16)}]
    let hit = 0
    for (let i = 0; i < data.length; i += 4) if (Math.abs(data[i] - want[0]) < 8 && Math.abs(data[i + 1] - want[1]) < 8 && Math.abs(data[i + 2] - want[2]) < 8) hit++
    return hit / ((x1 - x0) * (y1 - y0))
  })()`)

const transferGates = async (browser: Browser, port: number) => {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } })
  const page = await context.newPage()
  page.on("pageerror", (error) => console.log(`page error: ${error.message}`))
  await page.goto(`http://127.0.0.1:${port}/gates.html`)
  await page.waitForFunction("window.gatesReady === true")
  const match = await call<{ off: number; ink: number }>(page, "gates.svgMatch()")
  gate("svg match sample has shapes (pixels inked)", `${(match.ink * 100).toFixed(1)}%`, match.ink > 0.05)
  gate("svg export matches the canvas (pixels off)", `${(match.off * 100).toFixed(2)}%`, match.off < 0.01)
  const run = await call<{
    projectBytes: number
    projectWrite: number
    projectRead: number
    svgBytes: number
    svgWrite: number
    svgRead: number
    same: boolean
  }>(page, `gates.transfer(${count}, 3)`)
  const mb = (bytes: number) => `${(bytes / 1_048_576).toFixed(1)} MB`
  gate(`${count} shapes: .mappd size`, mb(run.projectBytes), true)
  gate(`${count} shapes: .mappd write`, run.projectWrite, run.projectWrite < 3000)
  gate(`${count} shapes: .mappd read`, run.projectRead, run.projectRead < 3000)
  gate(`${count} shapes: svg size`, mb(run.svgBytes), true)
  gate(`${count} shapes: svg write`, run.svgWrite, run.svgWrite < 3000)
  gate(`${count} shapes: svg read`, run.svgRead, run.svgRead < 3000)
  gate(`${count} shapes: both read back every shape`, run.same ? "yes" : "no", run.same)
  await context.close()
  await fileMenuGates(browser, port)
}

const fileMenuGates = async (browser: Browser, port: number) => {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, acceptDownloads: true })
  await context.addInitScript("delete window.showSaveFilePicker")
  const page = await context.newPage()
  page.on("pageerror", (error) => console.log(`file page error: ${error.message}`))
  await page.goto(`http://127.0.0.1:${port}/`)
  const ready = "document.querySelector('.bottom .counts') !== null && document.querySelector('.loading') === null"
  await waitFor(page, ready, 30_000)
  const total = () => page.evaluate("Number(document.querySelector('.bottom .counts .num').textContent.replace(/,/g, ''))") as Promise<number>
  const menu = async (label: string) => {
    await page.click("[aria-label='Project menu']")
    await page.getByRole("menuitem", { name: label }).click()
  }
  const stage = page.locator(".stage")
  for (const [x, y] of [[200, 200], [400, 300]] as const) {
    await page.keyboard.press("r")
    const box = (await stage.boundingBox())!
    await page.mouse.move(box.x + x, box.y + y)
    await page.mouse.down()
    await page.mouse.move(box.x + x + 80, box.y + y + 60, { steps: 4 })
    await page.mouse.up()
  }
  const drawn = await total()
  const projectDownload = page.waitForEvent("download")
  await menu("Download project")
  const project = await (await projectDownload).path()
  const svgDownload = page.waitForEvent("download")
  await menu("Export SVG")
  await page.click("dialog.export-dialog button:has-text('Export')")
  const svg = await (await svgDownload).path()
  const openChooser = page.waitForEvent("filechooser")
  await menu("Open file")
  await (await openChooser).setFiles({ name: "round.mappd", mimeType: "application/zip", buffer: readFileSync(project) })
  await waitFor(page, `${ready} && Number(document.querySelector('.bottom .counts .num').textContent) === ${drawn}`, 15_000).catch(() => 0)
  const opened = await total()
  const importChooser = page.waitForEvent("filechooser")
  await menu("Import SVG")
  await (await importChooser).setFiles({ name: "round.svg", mimeType: "image/svg+xml", buffer: readFileSync(svg) })
  await waitFor(page, `Number(document.querySelector('.bottom .counts .num').textContent) === ${drawn * 2}`, 15_000).catch(() => 0)
  const imported = await total()
  const foreignChooser = page.waitForEvent("filechooser")
  await menu("Import SVG")
  await (await foreignChooser).setFiles({ name: "other.svg", mimeType: "image/svg+xml", buffer: Buffer.from("<svg xmlns='http://www.w3.org/2000/svg'/>") })
  await waitFor(page, "document.querySelector('.toast')?.textContent.includes('not exported from mappd') === true", 5000).catch(() => 0)
  const foreign = await page.evaluate("document.querySelector('.toast')?.textContent ?? ''") as string
  gate("file menu: download, open, import svg", `drew ${drawn}, opened ${opened}, after import ${imported}`, drawn > 0 && opened === drawn && imported === drawn * 2)
  gate("file menu: foreign svg message", foreign.includes("not exported from mappd") ? "shown" : `"${foreign}"`, foreign.includes("not exported from mappd"))
  await context.close()
}

const renderGates = async (browser: Browser, port: number) => {
  for (const dpr of [1, 2]) {
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: dpr })
    const page = await context.newPage()
    page.on("pageerror", (error) => console.log(`page error: ${error.message}`))
    await page.goto(`http://127.0.0.1:${port}/gates.html`)
    await page.waitForFunction("window.gatesReady === true")
    await call(page, `gates.load(${smallDoc}, { x: 0, y: 0, width: 1920, height: 1080, color: "#ffffff" })`)
    await call(page, "gates.zoomTo(0.6, -100, -100)")
    await page.waitForTimeout(600)
    await call(page, `(() => {
      const s = gates.stage(); const c = gates.core(); const ctx = s.canvas.getContext("2d")
      window.coverage = []
      const solid = [...c.document.byId.values()].filter((e) => e.type !== "text")
      const rgb = (h) => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)]
      const compose = s.compose.bind(s)
      s.compose = () => {
        compose()
        const view = c.camera; const k = view.zoom * s.dpr; const W = s.canvas.width; const H = s.canvas.height
        const data = ctx.getImageData(0, 0, W, H).data
        const odd = []
        for (const e of solid) {
          const box = e.type === "circle" ? { x0: e.cx - e.r, y0: e.cy - e.r, x1: e.cx + e.r, y1: e.cy + e.r } : { x0: e.x, y0: e.y, x1: e.x + e.width, y1: e.y + e.height }
          const sx0 = Math.ceil((box.x0 - view.x) * k), sy0 = Math.ceil((box.y0 - view.y) * k), sx1 = Math.floor((box.x1 - view.x) * k), sy1 = Math.floor((box.y1 - view.y) * k)
          if (sx0 < 0 || sy0 < 0 || sx1 > W || sy1 > H || sx1 - sx0 < 6 || sy1 - sy0 < 6) continue
          const want = rgb(e.fill); let hit = 0
          for (let y = sy0; y < sy1; y++) for (let x = sx0; x < sx1; x++) { const i = (y * W + x) * 4; if (Math.abs(data[i] - want[0]) < 6 && Math.abs(data[i + 1] - want[1]) < 6 && Math.abs(data[i + 2] - want[2]) < 6) hit++ }
          const area = e.type === "circle" ? Math.PI * (e.r * k) ** 2 : (sx1 - sx0) * (sy1 - sy0)
          const ratio = hit / area
          if (ratio < 0.85 || ratio > 1.15) odd.push(e.name + " " + ratio.toFixed(2))
        }
        coverage.push(odd)
      }
    })()`)
    await page.mouse.move(700, 400)
    await page.keyboard.down("Control")
    for (let i = 0; i < 12; i++) {
      await page.mouse.wheel(0, -60)
      await page.waitForTimeout(16)
    }
    await page.waitForTimeout(300)
    for (let i = 0; i < 14; i++) {
      await page.mouse.wheel(0, 60)
      await page.waitForTimeout(16)
    }
    await page.keyboard.up("Control")
    await page.waitForTimeout(800)
    const coverage = await call<Array<Array<string>>>(page, "coverage")
    const torn = coverage.filter((odd) => odd.length > 0)
    gate(`wheel zoom draws every shape once at DPR ${dpr}`, `${torn.length} of ${coverage.length} frames off${torn.length > 0 ? `: ${torn[0]!.join(", ")}` : ""}`, coverage.length > 10 && torn.length === 0)
    await call(page, "gates.stage().compose = Object.getPrototypeOf(gates.stage()).compose.bind(gates.stage())")
    await call(page, "gates.zoomTo(0.6, -100, -100)")
    await page.waitForTimeout(400)
    if (dpr === 2) {
      await context.close()
      continue
    }

    const at = (x: number, y: number) => call<{ x: number; y: number }>(page, `gates.screenOf(${x}, ${y})`)
    const centre = await at(210, 150)
    await page.mouse.click(centre.x, centre.y)
    await page.waitForTimeout(500)
    const corner = await at(360, 240)
    await page.mouse.move(corner.x, corner.y)
    await page.mouse.down()
    for (let i = 1; i <= 12; i++) {
      await page.mouse.move(corner.x + i * 10, corner.y + i * 6)
      await page.waitForTimeout(16)
    }
    await frame(page)
    const grown = await inkOf(page, { x0: corner.x + 8, y0: corner.y - 60, x1: corner.x + 100, y1: corner.y + 50 }, "#c2410c")
    await page.mouse.up()
    await page.waitForTimeout(300)
    gate("a corner drag draws the shape at its new size while dragging", `${(grown * 100).toFixed(0)}% of the new strip filled`, grown > 0.8)
    await call(page, "gates.core().undo()")
    await page.waitForTimeout(300)

    await call(page, "gates.zoomTo(0.6, -100, -400)")
    await page.waitForTimeout(300)
    const start = await call<{ x: number; y: number }>(page, "(() => { const e = gates.core().document.byId.get('e5'); return { x: e.x, y: e.y } })()")
    const grab = await at(1030, 130)
    await page.mouse.move(grab.x, grab.y)
    await page.mouse.down()
    for (let i = 1; i <= 14; i++) {
      await page.mouse.move(grab.x, grab.y - i * 14)
      await page.waitForTimeout(16)
    }
    await frame(page)
    const top = await at(1030, 0)
    const pinned = await inkOf(page, { x0: top.x - 12, y0: top.y + 3, x1: top.x + 12, y1: top.y + 30 }, "#e5c07b")
    for (let i = 13; i >= 0; i--) {
      await page.mouse.move(grab.x, grab.y - i * 14)
      await page.waitForTimeout(16)
    }
    await page.mouse.up()
    await page.waitForTimeout(300)
    const end = await call<{ x: number; y: number }>(page, "(() => { const e = gates.core().document.byId.get('e5'); return { x: e.x, y: e.y } })()")
    gate(
      "a drag past the canvas edge stops at the edge, and back ends at the start",
      `start ${start.x}, ${start.y}, end ${end.x}, ${end.y}, ${(pinned * 100).toFixed(0)}% ink at the top edge mid-drag`,
      end.x === start.x && end.y === start.y && pinned > 0.8
    )

    await call(page, "gates.clearSelection()")
    await call(page, "gates.zoomTo(0.6, -100, -100)")
    await page.waitForTimeout(300)
    const edge = await at(1920, 540)
    await page.mouse.move(edge.x + 2, edge.y)
    await page.waitForTimeout(100)
    const cursor = await call<string>(page, "document.getElementById('host').style.cursor")
    await page.mouse.down()
    for (let i = 1; i <= 10; i++) await page.mouse.move(edge.x + 2 - i * 12, edge.y)
    await frame(page)
    const pill = await call<string>(page, "(() => { const p = document.querySelector('.stage-pill'); return p && !p.hidden ? p.textContent : '' })()")
    await page.mouse.up()
    await page.waitForTimeout(200)
    const wide = await call<number>(page, "gates.core().document.canvas.width")
    await call(page, "gates.core().undo()")
    await page.waitForTimeout(200)
    const back = await call<number>(page, "gates.core().document.canvas.width")
    gate(
      "the canvas edge drags to a new width, with a size pill, and one undo restores it",
      `cursor ${cursor.includes("image-set") ? "main's" : cursor.slice(0, 20)}, pill "${pill}", width 1920 to ${wide}, undo ${back}`,
      wide === 1720 && pill.startsWith("1720") && back === 1920 && cursor.includes("image-set")
    )

    const steps = "(() => { const h = gates.core().history; return h.undo.length + '/' + h.redo.length })()"
    await call(page, "gates.core().undo()")
    await page.waitForTimeout(100)
    const before = await call<string>(page, steps)
    await page.mouse.move(edge.x + 2, edge.y)
    await page.mouse.down()
    for (let i = 1; i <= 6; i++) await page.mouse.move(edge.x + 2 - i * 12, edge.y)
    await page.keyboard.press("Escape")
    await page.mouse.up()
    await page.waitForTimeout(200)
    const cancelled = { width: await call<number>(page, "gates.core().document.canvas.width"), steps: await call<string>(page, steps) }
    await page.mouse.move(edge.x + 2, edge.y)
    await page.mouse.down()
    for (let i = 1; i <= 6; i++) await page.mouse.move(edge.x + 2 - i * 12, edge.y)
    for (let i = 5; i >= 0; i--) await page.mouse.move(edge.x + 2 - i * 12, edge.y)
    await page.mouse.up()
    await page.waitForTimeout(200)
    const backAgain = { width: await call<number>(page, "gates.core().document.canvas.width"), steps: await call<string>(page, steps) }
    gate(
      "Escape on a canvas edge drag and a drag back to the start leave history alone",
      `undo/redo ${before}, after Escape ${cancelled.steps} width ${cancelled.width}, after out and back ${backAgain.steps} width ${backAgain.width}`,
      cancelled.width === 1920 && cancelled.steps === before && backAgain.steps === before && backAgain.width === 1920
    )

    const text = await at(1110, 470)
    await page.mouse.dblclick(text.x, text.y)
    await page.waitForTimeout(400)
    const box = { x0: (await at(1100, 450)).x, y0: (await at(1100, 450)).y, x1: (await at(1400, 490)).x, y1: (await at(1400, 490)).y }
    const editing = await call<boolean>(page, "document.querySelector('.stage-text:not([hidden])') !== null")
    const ghost = await inkOf(page, box, "#222222")
    await page.keyboard.press("End")
    await page.keyboard.type(" again")
    await page.keyboard.press("Escape")
    await page.waitForTimeout(400)
    const shown = await inkOf(page, box, "#222222")
    const committed = await call<string>(page, "gates.core().document.byId.get('e6').text")
    gate(
      "text editing hides the canvas copy, and the commit draws it once",
      `editor ${editing}, canvas ink while editing ${(ghost * 100).toFixed(2)}%, after ${(shown * 100).toFixed(2)}%, "${committed}"`,
      editing && ghost < 0.002 && shown > 0.005 && committed === "Hello world again"
    )

    await call(page, `gates.load([{ id: "t0", name: "text_0", orderKey: "a0", locked: false, visible: true, type: "text", x: 1650, y: 200, width: 270, height: 60, text: "this text runs into the right edge", fontSize: 24, fill: "#222222", bindable: false }], { x: 0, y: 0, width: 1920, height: 1080, color: "#ffffff" })`)
    await call(page, "gates.zoomTo(0.6, -100, -100)")
    await page.waitForTimeout(500)
    const lone = await at(1660, 210)
    await page.mouse.dblclick(lone.x, lone.y)
    await page.waitForTimeout(400)
    await page.keyboard.type(" of the canvas")
    await frame(page)
    const typed = await call<{ color: string }>(page, "({ color: document.querySelector('.stage-text').style.color })")
    const loneBox = { x0: (await at(1650, 190)).x, y0: (await at(1650, 190)).y, x1: (await at(1920, 0)).x, y1: (await at(1920, 400)).y }
    const loneInk = await inkOf(page, loneBox, "#222222")
    await page.keyboard.press("Escape")
    await page.waitForTimeout(300)
    gate(
      "editing the only text shows what you type and hides the old copy",
      `editor colour "${typed.color}", old ink under the editor ${(loneInk * 100).toFixed(2)}%`,
      typed.color !== "transparent" && typed.color !== "" && loneInk < 0.002
    )

    const pair = `[
      { id: "u0", name: "under", orderKey: "a0", locked: false, visible: true, type: "rect", x: 100, y: 100, width: 300, height: 200, fill: "#c2410c", stroke: "none", strokeWidth: 1, bindable: true },
      { id: "u1", name: "over", orderKey: "a1", locked: false, visible: true, type: "rect", x: 150, y: 150, width: 100, height: 80, fill: "#2255ee", stroke: "none", strokeWidth: 1, bindable: true }
    ]`
    await call(page, `gates.load(${pair}, { x: 0, y: 0, width: 1920, height: 1080, color: "#ffffff" })`)
    await call(page, "gates.zoomTo(0.6, -100, -100)")
    await waitFor(page, "gates.stage().stats.exact === true", 10_000)
    await call(page, `(() => {
      const s = gates.stage()
      window.liftSend = s.sync.port.send.bind(s.sync.port)
      s.sync.port.send = (message, transfer) => message.kind === "tiles" && message.variant > 0 ? undefined : liftSend(message, transfer)
      window.dragFrames = []
      const compose = s.compose.bind(s)
      s.compose = () => {
        compose()
        dragFrames.push({ moving: s.transformPreview() !== null, shown: s.stats.shown })
      }
    })()`)
    const grabAt = await at(200, 190)
    await page.mouse.move(grabAt.x, grabAt.y)
    await page.mouse.down()
    for (let i = 1; i <= 10; i++) {
      await page.mouse.move(grabAt.x + i * 20, grabAt.y)
      await page.waitForTimeout(16)
    }
    await frame(page)
    const spot = async (x0: number, y0: number, x1: number, y1: number) => {
      const a = await at(x0, y0)
      const b = await at(x1, y1)
      return { x0: a.x, y0: a.y, x1: b.x, y1: b.y }
    }
    const shift = 200 / 0.6
    const oldSpot = await spot(160, 160, 240, 220)
    const newSpot = await spot(160 + shift, 160, 240 + shift, 220)
    const mid = { ghost: await inkOf(page, oldSpot, "#2255ee"), under: await inkOf(page, oldSpot, "#c2410c"), moved: await inkOf(page, newSpot, "#2255ee") }
    await page.mouse.up()
    await frame(page)
    const after = { ghost: await inkOf(page, oldSpot, "#2255ee"), moved: await inkOf(page, newSpot, "#2255ee") }
    const drawn = await call<Array<{ moving: boolean; shown: string }>>(page, "dragFrames")
    await call(page, `(() => {
      const s = gates.stage()
      s.sync.port.send = liftSend
      s.compose = Object.getPrototypeOf(s).compose.bind(s)
      s.sync.requested.clear()
      s.wake()
    })()`)
    const frozen = drawn.filter((f) => f.moving && f.shown !== "live").length
    const moving = drawn.filter((f) => f.moving).length
    gate(
      "a drag on an unselected shape follows the pointer before its lift tiles land, with no copy at the start",
      `${frozen} of ${moving} moving frames still, start spot ${(mid.ghost * 100).toFixed(1)}% blue ${(mid.under * 100).toFixed(0)}% orange, new spot ${(mid.moved * 100).toFixed(0)}% blue, after release ${(after.ghost * 100).toFixed(1)}% and ${(after.moved * 100).toFixed(0)}%`,
      moving > 3 && frozen === 0 && mid.ghost < 0.01 && mid.under > 0.95 && mid.moved > 0.95 && after.ghost < 0.01 && after.moved > 0.95
    )
    await context.close()
  }
}

const pointPerfGates = async (browser: Browser, port: number) => {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 })
  const page = await context.newPage()
  page.on("pageerror", (error) => console.log(`page error: ${error.message}`))
  await page.goto(`http://127.0.0.1:${port}/gates.html`)
  await page.waitForFunction("window.gatesReady === true")
  const big = await call<{ zoom: number; active: boolean }>(page, "gates.bigPath(2400)")
  await page.waitForTimeout(2500)
  const glyphs = () => call<number>(page, "document.querySelectorAll('.ov-pt-anchors > *').length")
  const crowdNote = await call<string>(page, "gates.pointNote()")
  const crowdGlyphs = await glyphs()
  gate(
    "big path at fit zoom shows no point block",
    `${crowdGlyphs} glyphs, "${crowdNote}"`,
    big.active && crowdGlyphs === 0 && crowdNote.includes("Zoom in to see points")
  )
  await call(page, "gates.composes()")
  for (let i = 0; i < 40; i++) {
    await page.mouse.move(100 + i * 25, 400 + (i % 2) * 30)
    await call(page, "new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))")
  }
  const hover = (await call<Array<number>>(page, "gates.composes()")).sort((a, b) => a - b)
  const p50 = hover[Math.floor(hover.length * 0.5)] ?? Infinity
  const p95 = hover[Math.floor(hover.length * 0.95)] ?? Infinity
  gate("hover compose on a 2,400-knot path: p50, p95", `${p50.toFixed(2)}, ${p95.toFixed(2)} ms`, p50 <= 2 && p95 <= 4)
  await call(page, "gates.zoomTo(1, 100, 380)")
  await call(page, "new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))")
  const nearNote = await call<string>(page, "gates.pointNote()")
  const nearGlyphs = await glyphs()
  gate(
    "big path zoomed in shows its points",
    `${nearGlyphs} glyphs, "${nearNote}"`,
    nearGlyphs > 50 && !nearNote.includes("Zoom in")
  )
  await call(page, "gates.core().exitPoints()")
  await call(page, "gates.core().select({ kind: 'set', ids: ['big'] })")
  const tight = await call<TurnZone | null>(page, "gates.turnZone()")
  if (tight === null) gate("refused turn of a 2,400-knot path", "no turn zone", false)
  else await turnDrag(page, "refused turn of a 2,400-knot path", tight, false)
  await call(page, "gates.bigPath(2400, 12000)")
  await call(page, "gates.core().exitPoints()")
  await call(page, "gates.core().select({ kind: 'set', ids: ['big'] })")
  const zone = await call<TurnZone | null>(page, "gates.turnZone()")
  if (zone === null) gate("turn of a 2,400-knot path", "no turn zone", false)
  else {
    await call(page, "window.puts = gates.watchPuts('big')")
    await turnDrag(page, "turn of a 2,400-knot path", zone)
    await page.waitForTimeout(300)
    const sent = await call<{ seen: Array<{ chunks: number; last: string }>; chunks: number; last: string }>(page, "puts()")
    const final = sent.seen[sent.seen.length - 1]
    gate(
      "worker gets every chunk of the turned path",
      `${final?.chunks ?? 0} of ${sent.chunks} chunks in ${sent.seen.length} puts, end ${final?.last ?? "none"} vs ${sent.last}`,
      final !== undefined && sent.chunks > 1 && final.chunks === sent.chunks && final.last === sent.last
    )
  }
  await context.close()
}

const perfGates = async (browser: Browser, port: number) => {
  {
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

    await call(page, "gates.zoomTo(0.06, -600, -600)")
    await waitFor(page, "gates.stage().stats.exact === true", 30_000)
    await call(page, `(() => {
      const s = gates.stage()
      window.blank = []
      const choose = s.choose.bind(s)
      s.choose = (range, variant, ox, oy) => {
        const plan = choose(range, variant, ox, oy)
        blank.push(plan.gaps)
        return plan
      }
    })()`)
    await page.mouse.move(640, 400)
    await page.keyboard.down("Control")
    for (let i = 0; i < 6; i++) {
      await page.mouse.wheel(0, -100)
      await page.waitForTimeout(16)
    }
    await page.keyboard.up("Control")
    await page.waitForTimeout(800)
    const blank = await call<Array<number>>(page, "blank")
    await call(page, "gates.stage().choose = Object.getPrototypeOf(gates.stage()).choose.bind(gates.stage())")
    await call(page, "gates.zoomTo(0.5, 2000, 2000)")
    await waitFor(page, "gates.stage().stats.exact === true", 30_000)
    let stillFrames = 0
    let movingFrames = 0
    let tries = 0
    for (let attempt = 0; attempt < 3; attempt++) {
      const grab = await call<{ x: number; y: number } | null>(page, `gates.selectScattered(500, ${attempt + 11})`)
      await call(page, "gates.clearSelection()")
      if (grab === null) continue
      await waitFor(page, "gates.stage().stats.exact === true", 30_000)
      await call(page, `(() => {
        const s = gates.stage()
        window.dragFrames = []
        const compose = s.compose.bind(s)
        s.compose = () => {
          compose()
          dragFrames.push({ moving: s.transformPreview() !== null, shown: s.stats.shown })
        }
      })()`)
      await page.mouse.move(grab.x, grab.y)
      await page.mouse.down()
      for (let i = 1; i <= 12; i++) {
        await page.mouse.move(grab.x + i * 8, grab.y + i * 3)
        await page.waitForTimeout(16)
      }
      await page.mouse.up()
      await page.waitForTimeout(300)
      const drawn = await call<Array<{ moving: boolean; shown: string }>>(page, "dragFrames")
      await call(page, "gates.stage().compose = Object.getPrototypeOf(gates.stage()).compose.bind(gates.stage())")
      await call(page, "gates.core().undo()")
      stillFrames += drawn.filter((f) => f.moving && f.shown !== "live" && f.shown !== "layer").length
      movingFrames += drawn.filter((f) => f.moving).length
      tries++
    }
    await call(page, "gates.clearSelection()")
    gate(
      "press and drag on an unselected shape at 50k moves it from the first frame",
      `${stillFrames} still of ${movingFrames} moving frames over ${tries} drags`,
      tries === 3 && movingFrames > 10 && stillFrames === 0
    )
    gate(
      "wheel zoom at 50k leaves no blank cells",
      `${blank.filter((gaps) => gaps > 0).length} of ${blank.length} frames with blank cells`,
      blank.length > 3 && blank.every((gaps) => gaps === 0)
    )

    await call(page, "gates.zoomTo(0.5, 2000, 2000)")
    {
      await call(page, "gates.selectScattered(1, 21)")
      const zone = await call<TurnZone | null>(page, "gates.turnZone()")
      if (zone === null) gate("turn drag at 50k", "no turn zone", false)
      else {
        const moving = await turnDrag(page, "turn drag at 50k", zone)
        const still = moving.filter((frame) => frame.shown !== "live" && frame.shown !== "layer")
        gate(
          "turn drag at 50k leaves no copy at its start",
          `${still.length} still of ${moving.length} moving frames`,
          moving.length > 10 && still.length === 0
        )
        await call(page, "gates.core().undo()")
      }
      await call(page, "gates.clearSelection()")
    }

    await call(page, "gates.zoomTo(0.5, 2000, 2000)")
    {
      const many = await call<{ count: number } | null>(page, "gates.selectScattered(500, 5)")
      const zone = many === null ? null : await call<TurnZone | null>(page, "gates.turnZone()")
      if (zone === null) gate("turn drag above the live caps", "no turn zone", false)
      else {
        const moving = await turnDrag(page, "turn drag above the live caps", zone)
        const turned = moving.filter((frame) => frame.turned)
        const outlined = turned.filter((frame) => frame.outline).length
        const kinds = Array.from(new Set(turned.map((frame) => frame.shown))).join(", ")
        gate(
          "turn drag above the live caps shows a turned dashed outline",
          `${outlined} of ${turned.length} turned frames, shown ${kinds}, ${many!.count} selected`,
          turned.length > 10 && outlined >= turned.length - 1 && many!.count > 400
        )
        await call(page, "gates.core().undo()")
      }
      await call(page, "gates.clearSelection()")
    }

    await call(page, "gates.zoomTo(0.5, 2000, 2000)")
    const scattered = await call<{ count: number; x: number; y: number } | null>(page, "gates.selectScattered(500, 3)")
    if (scattered === null) gate("scattered drag", "no grab point", false)
    else {
      console.log(`  scattered selection: ${scattered.count}`)
      await drag(page, "scattered drag", scattered)
    }

    await call(page, "gates.zoomTo(0.5, -100, 2000)")
    await marqueeDrag(
      page,
      "marquee with live outlines",
      await call<{ x: number; y: number }>(page, "gates.screenOf(-60, 2200)"),
      await call<{ x: number; y: number }>(page, "gates.screenOf(500, 2800)")
    )
    await marqueeDrag(
      page,
      "marquee over about 1k",
      await call<{ x: number; y: number }>(page, "gates.screenOf(-60, 2200)"),
      await call<{ x: number; y: number }>(page, "gates.screenOf(1340, 3600)")
    )
    await call(page, "gates.zoomTo(0.06, -600, -600)")
    await marqueeDrag(
      page,
      "marquee over all",
      await call<{ x: number; y: number }>(page, "gates.screenOf(-400, -400)"),
      await call<{ x: number; y: number }>(page, "gates.screenOf(10200, 10200)")
    )

    await call(page, "gates.zoomTo(0.12, 0, 0)")
    const all = await call<{ x: number; y: number } | null>(page, "gates.selectAll()")
    if (all === null) gate("all drag", "no grab point", false)
    else await drag(page, "all drag", all)

    await call(page, "gates.clearSelection()")
    await page.mouse.move(1, 1)
    await page.waitForTimeout(1000)
    const idleFrom = await call<number>(page, "gates.frames()")
    await page.waitForTimeout(2000)
    const idleFrames = (await call<number>(page, "gates.frames()")) - idleFrom
    gate("idle stage frames over 2 s", String(idleFrames), idleFrames <= 4)
    await context.close()
  }
}

await main()
