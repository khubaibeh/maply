import { describe, expect, it } from "vitest"
import type { PathElement } from "../../domain/model.ts"
import { sequentialKeys } from "../../domain/order.ts"
import { PathBuilder } from "../../domain/path/path.ts"
import { loadedEngine } from "../../engine/testing.ts"
import { type PressInput, pressPoints, routedKey } from "./pointInput.ts"

const element: PathElement = {
  id: "p0",
  name: "path_1",
  orderKey: sequentialKeys(1)[0]!,
  locked: false,
  visible: true,
  type: "path",
  x: 0,
  y: 0,
  path: new PathBuilder().moveTo(0, 0).lineTo(100, 0).lineTo(200, 50).build(),
  closed: false,
  fill: "none",
  stroke: "#000000",
  strokeWidth: 2,
  bindable: true
}

const editing = () => {
  const engine = loadedEngine([element])
  if (engine.enterPoints("p0").kind !== "entered") throw new Error("no entry")
  return engine
}

const press = (double: boolean, mods: { shift?: boolean; alt?: boolean } = {}): PressInput => ({
  at: { x: 100, y: 0 },
  touch: false,
  density: "clear",
  shift: mods.shift ?? false,
  alt: mods.alt ?? false,
  double
})

describe("anchor double press", () => {
  it("acts as a plain press, so a quick click and drag still moves the anchor", () => {
    const engine = editing()
    const first = pressPoints(engine, press(false))
    if (first.kind !== "start") throw new Error(first.kind)
    first.before()
    const second = pressPoints(engine, press(true))
    expect(second.kind).toBe("start")
    if (second.kind !== "start") return
    expect(second.intent).toMatchObject({ kind: "anchors", node: 1, pull: false })
  })

  it("does nothing with Shift or Alt, so it never toggles or converts", () => {
    const engine = editing()
    expect(pressPoints(engine, press(true, { shift: true })).kind).toBe("done")
    expect(pressPoints(engine, press(true, { alt: true })).kind).toBe("done")
    expect(engine.session.points.marks.anchors).toEqual([])
  })
})

const clickAt = (engine: ReturnType<typeof editing>, x: number, y: number, shift = false) => {
  const out = pressPoints(engine, { at: { x, y }, touch: false, density: "clear", shift, alt: false, double: false })
  if (out.kind !== "start") return out.kind
  out.before()
  const started = engine.startGesture(out.intent)
  if (started.kind !== "started") throw new Error(started.kind)
  engine.commitGesture(started.id, { x, y, shift, alt: false, mod: false })
  out.after?.()
  return out.intent.kind
}

describe("plain clicks in point mode", () => {
  it("clears the point selection on empty space, then exits on the next empty click", () => {
    const engine = editing()
    engine.selectPoints({ kind: "anchor", node: 1, toggle: false })
    expect(clickAt(engine, 500, 500)).toBe("point-marquee")
    expect(engine.session.points.active).toBe(true)
    expect(engine.session.points.marks.anchors).toEqual([])
    expect(clickAt(engine, 500, 500)).toBe("point-marquee")
    expect(engine.session.points.active).toBe(false)
    expect(engine.session.selection.ids).toEqual(["p0"])
  })

  it("starts a point marquee from empty space with nothing selected, and stays after a drag", () => {
    const engine = editing()
    const out = pressPoints(engine, { at: { x: 80, y: -40 }, touch: false, density: "clear", shift: false, alt: false, double: false })
    if (out.kind !== "start") throw new Error(out.kind)
    expect(engine.session.points.active).toBe(true)
    const started = engine.startGesture(out.intent)
    if (started.kind !== "started") throw new Error(started.kind)
    engine.moveGesture(started.id, { x: 120, y: 40, shift: false, alt: false, mod: false })
    engine.commitGesture(started.id, { x: 120, y: 40, shift: false, alt: false, mod: false })
    expect(engine.session.points.active).toBe(true)
    expect(engine.session.points.marks.anchors).toEqual([1])
    const empty = pressPoints(engine, { at: { x: 400, y: 400 }, touch: false, density: "clear", shift: false, alt: false, double: false })
    if (empty.kind !== "start") throw new Error(empty.kind)
    const again = engine.startGesture(empty.intent)
    if (again.kind !== "started") throw new Error(again.kind)
    engine.moveGesture(again.id, { x: 500, y: 500, shift: false, alt: false, mod: false })
    engine.commitGesture(again.id, { x: 500, y: 500, shift: false, alt: false, mod: false })
    expect(engine.session.points.active).toBe(true)
  })

  it("keeps the point selection on a Shift click", () => {
    const engine = editing()
    engine.selectPoints({ kind: "anchor", node: 1, toggle: false })
    expect(clickAt(engine, 500, 500, true)).toBe("point-marquee")
    expect(engine.session.points.marks.anchors).toEqual([1])
  })

  it("clears but stays on a click in the target's fill", () => {
    const filled: PathElement = {
      ...element,
      path: new PathBuilder().moveTo(0, 0).lineTo(300, 0).lineTo(150, 300).close().build(),
      closed: true,
      fill: "#c8e6c9"
    }
    const engine = loadedEngine([filled])
    if (engine.enterPoints("p0").kind !== "entered") throw new Error("no entry")
    engine.selectPoints({ kind: "anchor", node: 1, toggle: false })
    expect(clickAt(engine, 150, 100)).toBe("point-marquee")
    expect(engine.session.points.marks.anchors).toEqual([])
    expect(clickAt(engine, 150, 100)).toBe("point-marquee")
    expect(engine.session.points.active).toBe(true)
  })
})

describe("keys routed from panel focus", () => {
  const key = (k: string, mod = false) => ({ key: k, shift: false, mod, alt: false })

  it("routes object commands but leaves native control keys alone", () => {
    for (const k of ["Delete", "Backspace", "Escape", "ArrowLeft", "ArrowDown"]) expect(routedKey(key(k))).toBe(true)
    expect(routedKey(key("a", true))).toBe(true)
    expect(routedKey(key("D", true))).toBe(true)
    expect(routedKey(key("x", true))).toBe(true)
    for (const k of ["Tab", "Enter", " ", "a", "z"]) expect(routedKey(key(k))).toBe(false)
    expect(routedKey(key("z", true))).toBe(false)
    expect(routedKey(key("c", true))).toBe(false)
  })
})

describe("transform points box", () => {
  const pressAt = (engine: ReturnType<typeof editing>, x: number, y: number) =>
    pressPoints(engine, { at: { x, y }, touch: false, density: "clear", shift: false, alt: false, double: false })

  it("puts its handles outside the selected anchors, so both stay reachable", () => {
    const engine = editing()
    engine.setPointFlags({ boxOn: true })
    engine.selectPoints({ kind: "all" })
    const corner = pressAt(engine, -10, -10)
    expect(corner.kind === "start" ? corner.intent : null).toMatchObject({ kind: "point-box", handle: "nw" })
    const anchor = pressAt(engine, 0, 0)
    expect(anchor.kind === "start" ? anchor.intent : null).toMatchObject({ kind: "anchors", node: 0 })
  })

  it("stays on for the session and shows again with 2 or more points", () => {
    const engine = editing()
    engine.setPointFlags({ boxOn: true })
    const editor = engine.session.points
    expect(editor.boxOn).toBe(true)
    expect(editor.boxShown).toBe(false)
    engine.selectPoints({ kind: "anchor", node: 0, toggle: false })
    expect(editor.boxShown).toBe(false)
    engine.selectPoints({ kind: "all" })
    expect(editor.boxShown).toBe(true)
    engine.selectPoints({ kind: "anchor", node: 1, toggle: false })
    expect(editor.boxOn).toBe(true)
    engine.selectPoints({ kind: "all" })
    expect(editor.boxShown).toBe(true)
  })
})
