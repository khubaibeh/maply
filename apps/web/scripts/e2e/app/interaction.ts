import { Effect, Option, Schema } from "effect"
import { check } from "../report.ts"
import type { Box, Tab } from "../tab.ts"
import { pause } from "../time.ts"
import { curveChecks, pointEntryChecks, pointKeyChecks } from "./points.ts"
import {
  clearAll,
  clickStageCorner,
  counts,
  countsText,
  cursorAt,
  dragTo,
  pressedTool,
  type Stage,
  stageOf,
  stagePill
} from "./ui.ts"

const settle = pause(80)

const turnFrame = "document.querySelector('.stage-overlay g.ov-turn')?.getAttribute('transform') ?? ''"

const editorUp = "(() => { const node = document.querySelector('.stage-text'); return node !== null && !node.hidden && document.activeElement === node })()"

const cropOpen = "document.querySelector('.stage-crop')?.hidden === false"

const typeRotation = (tab: Tab, value: string) =>
  Effect.gen(function*() {
    yield* tab.clickOn("[aria-label='Rotation']")
    yield* tab.fill("[aria-label='Rotation']", value)
    yield* tab.press("Enter")
    yield* settle
  })

const drawRect = (tab: Tab, { at }: Stage) =>
  Effect.gen(function*() {
    yield* tab.press("r")
    yield* dragTo(tab, at(300, 200), at(420, 260))
    yield* settle
    yield* tab.press("v")
  })

const undoFromCorner = (tab: Tab, { at }: Stage) =>
  Effect.gen(function*() {
    yield* clickStageCorner(tab)
    yield* tab.press("Control+z")
    yield* settle
    yield* tab.click(at(360, 230))
    yield* settle
  })

const drawChecks = (tab: Tab, { at, box: stage }: Stage) =>
  Effect.gen(function*() {
    yield* tab.press("r")
    yield* dragTo(tab, at(300, 200), at(400.4, 300.6))
    yield* settle
    const drawn = { w: yield* tab.field("Width"), h: yield* tab.field("Height") }
    const whole = Number.isInteger(yield* tab.field("X position")) && Number.isInteger(drawn.w) && Number.isInteger(drawn.h)
    yield* check("draw gives whole sizes", `${drawn.w} × ${drawn.h}`, whole && drawn.w > 90 && drawn.h > 90)
    const first = { y: yield* tab.field("Y position"), h: drawn.h }

    yield* tab.press("r")
    yield* tab.move(at(430, 203))
    yield* tab.down
    yield* tab.move(at(470, 250), 4)
    yield* settle
    const drawPill = yield* stagePill(tab)
    yield* tab.move(at(500, 298), 4)
    yield* tab.up
    yield* settle
    const snapped = { y: yield* tab.field("Y position"), h: yield* tab.field("Height") }
    yield* check(
      "draw snaps to nearby edges",
      `top ${snapped.y} to ${first.y}, bottom ${snapped.y + snapped.h} to ${first.y + first.h}`,
      snapped.y === first.y && snapped.y + snapped.h === first.y + first.h
    )
    yield* tab.press("v")
    yield* tab.move(at(465, 250))
    yield* tab.down
    yield* tab.move(at(485, 262), 4)
    yield* settle
    const movePill = yield* stagePill(tab)
    yield* tab.up
    yield* settle
    const moved = { x: yield* tab.field("X position"), y: yield* tab.field("Y position") }
    const pillHidden = yield* tab.flag("document.querySelector('.stage-pill')?.hidden === true")
    yield* check(
      "size pill on draw and move",
      `draw "${drawPill}", move "${movePill}" at ${moved.x}, ${moved.y}, hidden after ${pillHidden}`,
      /^\d+ × \d+$/.test(drawPill) && movePill === `${moved.x}, ${moved.y}` && pillHidden
    )
    yield* tab.press("Delete")
    yield* settle

    yield* tab.press("r")
    yield* tab.move(at(stage.width - 60, stage.height - 60))
    yield* tab.down
    yield* tab.move(at(stage.width - 28, stage.height - 28), 4)
    yield* settle
    const edgePill = yield* tab.findBox(".stage-pill")
    yield* tab.up
    yield* settle
    const inside = (pill: Box) =>
      pill.x >= stage.x && pill.y >= stage.y && pill.x + pill.width <= stage.x + stage.width && pill.y + pill.height <= stage.y + stage.height
    yield* check(
      "size pill stays inside the stage",
      Option.match(edgePill, {
        onNone: () => "no pill",
        onSome: (pill) =>
          `pill ${Math.round(pill.x - stage.x)}..${Math.round(pill.x + pill.width - stage.x)}, ${Math.round(pill.y - stage.y)}..${
            Math.round(pill.y + pill.height - stage.y)
          } in ${stage.width} × ${stage.height}`
      }),
      Option.exists(edgePill, inside)
    )
    yield* tab.press("Delete")
    yield* settle
  })

const rotationChecks = (tab: Tab, stage: Stage) =>
  Effect.gen(function*() {
    const { at } = stage
    yield* drawRect(tab, stage)
    const plain = { w: yield* tab.field("Width"), h: yield* tab.field("Height") }
    yield* tab.press("Shift+R")
    yield* settle
    const quarter = { r: yield* tab.field("Rotation"), w: yield* tab.field("Width"), h: yield* tab.field("Height") }
    const turnedFrame = yield* tab.text(turnFrame)
    yield* typeRotation(tab, "30+15")
    const summed = yield* tab.field("Rotation")
    yield* tab.clickOn("[aria-label='Reset rotation']")
    yield* settle
    const reset = yield* tab.field("Rotation")
    const plainFrame = yield* tab.flag("document.querySelector('.stage-overlay g.ov-turn')?.hasAttribute('transform') === true")
    yield* undoFromCorner(tab, stage)
    const undone = yield* tab.field("Rotation")
    yield* check(
      "rotation: Shift+R, typed sum, reset and undo",
      `quarter ${quarter.r}° ${quarter.w} × ${quarter.h} "${turnedFrame}", typed ${summed}, reset ${reset} frame ${plainFrame}, undo ${undone}`,
      quarter.r === 90 && quarter.w === plain.w && quarter.h === plain.h && turnedFrame.startsWith("rotate(90 ") &&
        summed === 45 && reset === 0 && !plainFrame && undone === 45
    )
    yield* tab.press("Delete")
    yield* settle

    yield* drawRect(tab, stage)
    yield* tab.move(at(431, 271))
    yield* settle
    const turnCorner = tab.text(`(() => {
      const cursor = [...document.querySelectorAll('.stage, .stage *')].map((e) => e.style.cursor).find((c) => c.includes('alias')) ?? ''
      const svg = decodeURIComponent(cursor)
      if (cursor === '') return ''
      if (svg.includes('matrix(-1 0 0 -1 200 200)')) return 'se'
      if (svg.includes('matrix(-1 0 0 1 200 0)')) return 'ne'
      if (svg.includes('matrix(1 0 0 -1 0 200)')) return 'sw'
      return 'nw'
    })()`)
    const hoverCursor = yield* turnCorner
    yield* tab.down
    yield* tab.move(at(400, 300), 4)
    yield* tab.move(at(322, 300), 4)
    yield* settle
    const dragCursor = yield* turnCorner
    const turnPill = yield* stagePill(tab)
    const dragFrame = yield* tab.text(turnFrame)
    yield* tab.up
    yield* settle
    const turned = yield* tab.field("Rotation")
    yield* undoFromCorner(tab, stage)
    const back = yield* tab.field("Rotation")
    yield* check(
      "rotation: drag outside a corner, pill, pull to 90 and undo",
      `cursor ${hoverCursor || "missing"} then ${dragCursor || "missing"}, pill "${turnPill}", frame "${dragFrame}", angle ${turned}, undo ${back}`,
      hoverCursor === "se" && dragCursor === "sw" && turnPill === "90°" && dragFrame.startsWith("rotate(90 ") && turned === 90 && back === 0
    )
    yield* tab.press("Delete")
    yield* settle

    yield* drawRect(tab, stage)
    yield* typeRotation(tab, "30")
    const start = { w: yield* tab.field("Width"), h: yield* tab.field("Height") }
    const grip = yield* tab.findBox(".stage-overlay .ov-handle-e")
    let sizePill = ""
    if (Option.isSome(grip)) {
      const cx = grip.value.x + grip.value.width / 2
      const cy = grip.value.y + grip.value.height / 2
      const reach = 40
      yield* tab.move({ x: cx, y: cy })
      yield* tab.down
      yield* tab.move({ x: cx + reach * Math.cos(Math.PI / 6), y: cy + reach * Math.sin(Math.PI / 6) }, 6)
      yield* settle
      sizePill = yield* stagePill(tab)
      yield* tab.up
      yield* settle
    }
    const end = { r: yield* tab.field("Rotation"), w: yield* tab.field("Width"), h: yield* tab.field("Height") }
    yield* check(
      "rotation: handle drag on a 30° shape resizes its own width",
      `start ${start.w} × ${start.h}, pill "${sizePill}", end ${end.w} × ${end.h} at ${end.r}°`,
      Option.isSome(grip) && end.r === 30 && end.h === start.h && end.w > start.w + 10 && sizePill === `${end.w} × ${end.h}`
    )
    yield* tab.press("Delete")
    yield* settle
    yield* tab.click(at(350, 250))
    yield* settle
  })

const fieldAndSmallChecks = (tab: Tab, { at }: Stage) =>
  Effect.gen(function*() {
    yield* tab.clickOn("[aria-label='X position']")
    yield* tab.fill("[aria-label='X position']", "333")
    yield* tab.click(at(620, 660))
    yield* settle
    yield* tab.press("Control+a")
    yield* settle
    const blurred = yield* tab.field("X position")
    yield* check("field keeps its value when the canvas takes the click", String(blurred), blurred === 333)
    yield* tab.press("Escape")

    yield* tab.press("r")
    yield* dragTo(tab, at(500, 450), at(506, 456), 4)
    yield* settle
    yield* tab.press("v")
    const tinyBefore = { x: yield* tab.field("X position"), w: yield* tab.field("Width") }
    yield* dragTo(tab, at(503, 453), at(553, 453))
    yield* settle
    const tinyAfter = { x: yield* tab.field("X position"), w: yield* tab.field("Width") }
    yield* check(
      "small shape moves instead of resizing",
      `x ${tinyBefore.x} to ${tinyAfter.x}, w ${tinyBefore.w} to ${tinyAfter.w}`,
      tinyAfter.x - tinyBefore.x >= 45 && tinyAfter.w === tinyBefore.w
    )
  })

const marqueeChecks = (tab: Tab, { at }: Stage) =>
  Effect.gen(function*() {
    yield* tab.press("r")
    yield* dragTo(tab, at(150, 350), at(550, 600))
    yield* settle
    yield* tab.press("Control+Shift+l")
    yield* settle
    yield* tab.press("r")
    yield* dragTo(tab, at(300, 450), at(340, 490))
    yield* settle
    yield* tab.press("v")
    yield* tab.press("Escape")
    yield* tab.move(at(280, 430))
    yield* tab.down
    const lags: Array<string> = []
    for (let i = 1; i <= 8; i++) {
      yield* tab.move(at(280 + i * 10, 430 + i * 10))
      yield* pause(40)
      const width = Number(yield* tab.attribute(".ov-marquee", "width"))
      if (i > 1 && Math.abs(width - i * 10) > 1) lags.push(`step ${i}: ${width}`)
    }
    yield* tab.up
    yield* settle
    yield* check("marquee overlay follows every step", lags.length === 0 ? "all 7 steps match" : lags.join(", "), lags.length === 0)
    const marquee = yield* counts(tab)
    const marqueeX = marquee.selected === 1 ? yield* tab.field("X position") : NaN
    yield* check("marquee starts on a locked shape", `${marquee.selected} selected`, marquee.selected === 1 && marqueeX > 250)
    yield* tab.press("Escape")
  })

const penChecks = (tab: Tab, { at }: Stage) =>
  Effect.gen(function*() {
    yield* tab.press("p")
    const before = yield* counts(tab)
    yield* tab.click(at(450, 90))
    yield* tab.click(at(530, 120))
    yield* tab.click(at(510, 190))
    yield* tab.doubleClick(at(450, 210))
    yield* settle
    const path = yield* counts(tab)
    const penKept = yield* pressedTool(tab, "Path (P)")
    yield* check("double-click finishes a path and keeps the pen", `${before.total} to ${path.total}, pen ${penKept}`, path.total === before.total + 1 && penKept)
    yield* tab.press("v")
    yield* tab.press("Escape")
    return path.total
  })

const TextBox = Schema.Struct({ x: Schema.Number, y: Schema.Number, width: Schema.Number, height: Schema.Number })

const textChecks = (tab: Tab, { at, box: stage }: Stage, pathTotal: number) =>
  Effect.gen(function*() {
    yield* tab.press("t")
    yield* tab.click(at(60, 80))
    yield* settle
    const editorOpen = yield* tab.flag(editorUp)
    yield* tab.type("hover rpt")
    const toolKept = !(yield* pressedTool(tab, "Rectangle (R)"))
    yield* tab.press("Escape")
    yield* settle
    const typed = yield* counts(tab)
    const textValue = yield* tab.inputValue("[aria-label='Text content']").pipe(Effect.orElseSucceed(() => ""))
    yield* check(
      "text tool types in place",
      `editor ${editorOpen}, tool keys quiet ${toolKept}, text "${textValue}"`,
      editorOpen && toolKept && typed.total === pathTotal + 1 && textValue === "hover rpt"
    )
    const textBox = yield* tab.decode(
      TextBox,
      "(() => { const n = document.querySelector('.ov-selection'); return { x: Number(n.getAttribute('x')), y: Number(n.getAttribute('y')), width: Number(n.getAttribute('width')), height: Number(n.getAttribute('height')) } })()"
    )
    const opens: Array<boolean> = []
    for (const dx of [textBox.width / 2, 2]) {
      yield* tab.press("Escape")
      yield* tab.click({ x: stage.x + textBox.x + textBox.width / 2, y: stage.y + textBox.y + textBox.height / 2 })
      yield* settle
      yield* tab.doubleClick({ x: stage.x + textBox.x + dx, y: stage.y + textBox.y + textBox.height / 2 })
      yield* pause(150)
      opens.push(yield* tab.flag(editorUp))
      yield* tab.press("Escape")
      yield* settle
    }
    yield* check("double-click opens a selected text", `centre ${opens[0]}, edge ${opens[1]}`, opens.every((open) => open))
    yield* tab.press("Escape")

    const middle = { x: stage.x + textBox.x + textBox.width / 2, y: stage.y + textBox.y + textBox.height / 2 }
    yield* pause(600)
    yield* tab.click(middle)
    yield* settle
    yield* typeRotation(tab, "30")
    const high = yield* tab.field("Height")
    yield* tab.doubleClick(middle)
    yield* pause(150)
    const open = yield* tab.flag(editorUp)
    const turn = yield* tab.text("document.querySelector('.stage-text')?.style.transform ?? ''")
    yield* tab.press("End")
    yield* tab.type(" and more")
    yield* tab.press("Escape")
    yield* settle
    const editorShut = !(yield* tab.flag(editorUp))
    if ((yield* tab.use("count the rotation fields", (page) => page.locator("[aria-label='Rotation']").count())) === 0) {
      yield* tab.click(middle)
      yield* settle
    }
    const after = { r: yield* tab.field("Rotation"), h: yield* tab.field("Height") }
    const kept = yield* tab.inputValue("[aria-label='Text content']").pipe(Effect.orElseSucceed(() => ""))
    yield* check(
      "rotation: a turned text edits in a turned box",
      `editor ${open} "${turn}", closed ${editorShut}, text "${kept}", height ${high} to ${after.h} at ${after.r}°`,
      open && editorShut && turn.startsWith("rotate(30deg)") && kept === "hover rpt and more" && after.h > high && after.r === 30
    )
    yield* clickStageCorner(tab)
    yield* tab.press("Control+z")
    yield* settle
    yield* tab.press("Control+z")
    yield* settle
    yield* tab.press("Escape")
  })

const toolAndLabelChecks = (tab: Tab, { at }: Stage) =>
  Effect.gen(function*() {
    const keepStart = yield* counts(tab)
    yield* tab.clickOn("[aria-label='Rectangle (R)']")
    yield* dragTo(tab, at(60, 500), at(110, 540))
    yield* dragTo(tab, at(130, 500), at(180, 540))
    yield* settle
    const rectKept = yield* pressedTool(tab, "Rectangle (R)")
    yield* tab.press("Escape")
    yield* settle
    const selectBack = yield* pressedTool(tab, "Select (V)")
    const keepEnd = yield* counts(tab)
    yield* check(
      "a draw tool stays on after each draft",
      `${keepEnd.total - keepStart.total} drawn, kept ${rectKept}, select after Escape ${selectBack}`,
      keepEnd.total === keepStart.total + 2 && rectKept && selectBack
    )
    const labelBefore = yield* counts(tab)
    const labelText = String(yield* tab.textContent(".stage-frame-label"))
    yield* tab.clickOn(".stage-frame-label")
    yield* settle
    const labelAfter = yield* counts(tab)
    const canvasShown = yield* tab.use("check the canvas width field", (page) => page.locator("[aria-label='Canvas width']").isVisible())
    yield* check(
      "frame label shows canvas settings",
      `"${labelText}", ${labelBefore.selected} to ${labelAfter.selected} selected, canvas fields ${canvasShown}`,
      /^Canvas · \d+ × \d+$/.test(labelText) && labelBefore.selected > 0 && labelAfter.selected === 0 && canvasShown
    )
    yield* tab.press("Escape")
  })

const cropChecks = (tab: Tab, { at }: Stage) =>
  Effect.gen(function*() {
    const png = Buffer.from(
      yield* tab.text(`(() => {
      const canvas = document.createElement("canvas")
      canvas.width = 300
      canvas.height = 150
      const ctx = canvas.getContext("2d")
      ctx.fillStyle = "#3a7"
      ctx.fillRect(0, 0, 300, 150)
      ctx.fillStyle = "#a37"
      ctx.fillRect(150, 0, 150, 150)
      return canvas.toDataURL("image/png").split(",")[1]
    })()`),
      "base64"
    )
    const imageStart = yield* counts(tab)
    yield* tab.chooseFile(
      Effect.andThen(tab.press("i"), tab.click(at(420, 260))),
      { name: "crop.png", mimeType: "image/png", buffer: png }
    )
    yield* tab.waitFor(`(${countsText}).startsWith("${imageStart.total + 1}")`)
    yield* settle
    yield* tab.press("v")
    const image = { x: yield* tab.field("X position"), w: yield* tab.field("Width") }
    const cropWindow = tab.box(".stage-crop .crop-window")
    yield* tab.doubleClick(at(420, 260))
    yield* settle
    const opened = yield* tab.flag(cropOpen)
    const frame = yield* cropWindow
    yield* dragTo(tab, { x: frame.x + 1, y: frame.y + frame.height / 2 }, { x: frame.x + 21, y: frame.y + frame.height / 2 })
    yield* tab.press("Enter")
    yield* settle
    const cropped = { x: yield* tab.field("X position"), w: yield* tab.field("Width"), open: yield* tab.flag(cropOpen) }
    yield* tab.press("Control+z")
    yield* settle
    const undone = yield* tab.field("Width")
    yield* check(
      "crop from an edge in one undo step",
      `open ${opened}, x ${image.x} to ${cropped.x}, w ${image.w} to ${cropped.w}, closed ${!cropped.open}, undo w ${undone}`,
      opened && cropped.x > image.x && cropped.w < image.w && Math.abs(cropped.x + cropped.w - image.x - image.w) <= 1 &&
        !cropped.open && undone === image.w
    )
    yield* tab.use("click Crop", (page) => page.getByRole("toolbar", { name: "Image" }).getByRole("button", { name: "Crop", exact: true }).click())
    yield* settle
    const viaBar = yield* tab.flag(cropOpen)
    const again = yield* cropWindow
    yield* dragTo(
      tab,
      { x: again.x + again.width - 1, y: again.y + again.height / 2 },
      { x: again.x + again.width - 25, y: again.y + again.height / 2 }
    )
    yield* tab.press("Escape")
    yield* settle
    const kept = { w: yield* tab.field("Width"), open: yield* tab.flag(cropOpen) }
    yield* check(
      "crop button opens and Escape cancels",
      `open ${viaBar}, w ${image.w} to ${kept.w}, closed ${!kept.open}`,
      viaBar && kept.w === image.w && !kept.open
    )
    yield* tab.press("Delete")
    yield* settle
  })

const panChecks = (tab: Tab, { at }: Stage) =>
  Effect.gen(function*() {
    yield* tab.move(at(540, 680))
    yield* settle
    const left = yield* cursorAt(tab)
    yield* tab.clickOn(".panel-left .panel-title")
    yield* tab.move(at(640, 680))
    yield* settle
    const panFrom = yield* cursorAt(tab)
    const scale = (panFrom.x - left.x) / 100
    yield* tab.keyDown("Space")
    yield* tab.down
    yield* tab.move(at(540, 630), 6)
    yield* tab.up
    yield* tab.keyUp("Space")
    yield* tab.move(at(640, 681))
    yield* tab.move(at(640, 680))
    yield* settle
    const panTo = yield* cursorAt(tab)
    const focus = yield* tab.text("document.activeElement?.tagName ?? ''")
    yield* tab.down
    yield* tab.move(at(620, 660), 4)
    yield* tab.up
    const after = yield* cursorAt(tab)
    const stuck = Math.abs(after.x - (panTo.x - 20 * scale)) > 3 * scale
    const slack = 2 * scale + 1
    yield* check(
      "space pans from anywhere and lets go",
      `world moved ${panTo.x - panFrom.x}, ${panTo.y - panFrom.y} at ${scale.toFixed(2)}/px; focus ${focus}; stuck ${stuck}`,
      Math.abs(panTo.x - panFrom.x - 100 * scale) <= slack && Math.abs(panTo.y - panFrom.y - 50 * scale) <= slack && !stuck
    )
    yield* tab.press("Escape")
  })

export const interactionChecks = (tab: Tab) =>
  Effect.gen(function*() {
    const stage = yield* stageOf(tab)
    yield* clearAll(tab, settle)
    yield* drawChecks(tab, stage)
    yield* rotationChecks(tab, stage)
    yield* fieldAndSmallChecks(tab, stage)
    yield* marqueeChecks(tab, stage)
    const pathTotal = yield* penChecks(tab, stage)
    yield* curveChecks(tab, stage.at, settle)
    yield* pointKeyChecks(tab, stage.at, settle)
    yield* pointEntryChecks(tab, stage.at, settle)
    yield* textChecks(tab, stage, pathTotal)
    yield* toolAndLabelChecks(tab, stage)
    yield* cropChecks(tab, stage)
    yield* panChecks(tab, stage)
  })
