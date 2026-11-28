import { describe, expect, it } from "vitest"
import { resizeMember, roundElement } from "./geometry.ts"
import type { Affine, Element } from "./model.ts"

const base = { id: "a", name: "a", orderKey: "a0", locked: false, visible: true }

const rect: Element = { ...base, type: "rect", x: 10, y: 10, width: 30, height: 20, fill: "#000000", stroke: "none", strokeWidth: 1, bindable: true }
const circle: Element = { ...base, type: "circle", cx: 50, cy: 50, r: 10, fill: "#000000", stroke: "none", strokeWidth: 1, bindable: true }
const text: Element = { ...base, type: "text", x: 100, y: 100, width: 60, height: 30, text: "Hi", fontSize: 24, fill: "#000000", bindable: false }

const scale = (k: number, ox: number, oy: number): Affine => ({ a: k, b: 0, c: 0, d: k, e: ox - ox * k, f: oy - oy * k })

const whole = (values: ReadonlyArray<number>) => values.every((value) => Number.isInteger(value))

describe("group resize", () => {
  it("rounds the edges of every member", () => {
    const m = scale(1.137, 3, 7)
    const out = resizeMember(rect, m, true)
    if (out.type !== "rect") throw new Error("type")
    expect(whole([out.x, out.y, out.width, out.height])).toBe(true)
    expect(out.x + out.width).toBe(Math.round(m.a * (10 + 30) + m.e))
  })

  it("rounds the centre and radius of a circle", () => {
    const out = resizeMember(circle, scale(1.37, 0, 0), true)
    if (out.type !== "circle") throw new Error("type")
    expect(whole([out.cx, out.cy, out.r])).toBe(true)
  })

  it("moves a text in a group and keeps its size and font", () => {
    const out = resizeMember(text, scale(2, 0, 0), true)
    if (out.type !== "text") throw new Error("type")
    expect({ width: out.width, height: out.height, fontSize: out.fontSize }).toEqual({ width: 60, height: 30, fontSize: 24 })
    expect({ x: out.x, y: out.y }).toEqual({ x: 230, y: 215 })
  })

  it("resizes the box of a text on its own", () => {
    const out = resizeMember(text, scale(2, 100, 100), false)
    if (out.type !== "text") throw new Error("type")
    expect({ width: out.width, height: out.height }).toEqual({ width: 120, height: 60 })
  })

  it("keeps a collapsed box at one unit", () => {
    const out = roundElement({ ...base, type: "rect", x: 0.2, y: 0.2, width: 0.1, height: 0.1, fill: "#000000", stroke: "none", strokeWidth: 1, bindable: true })
    if (out.type !== "rect") throw new Error("type")
    expect({ width: out.width, height: out.height }).toEqual({ width: 1, height: 1 })
  })
})
