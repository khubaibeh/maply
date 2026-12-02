import { describe, expect, it } from "vitest"
import type { TextElement } from "../../domain/model.ts"
import { type Context2D, drawElement, noAssets } from "./draw.ts"

const recorder = () => {
  const calls: Array<{ readonly name: string; readonly args: ReadonlyArray<unknown> }> = []
  let matrix = { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 }
  const ctx = new Proxy({}, {
    get: (_, name: string) => {
      if (name === "getTransform") return () => matrix
      if (name === "setTransform") return (m: typeof matrix) => {
        calls.push({ name, args: [m] })
        matrix = m
      }
      if (name === "measureText") return (value: string) => ({ width: value.length * 10 })
      return (...args: ReadonlyArray<unknown>) => calls.push({ name, args })
    },
    set: () => true
  }) as unknown as Context2D
  return { ctx, calls }
}

const text: TextElement = {
  id: "t",
  orderKey: "a0",
  type: "text",
  name: "t",
  locked: false,
  visible: true,
  x: 100,
  y: 200,
  width: 120,
  height: 30,
  text: "hello",
  fontSize: 24,
  fill: "#000000",
  bindable: false,
  rotation: 180
}

describe("turned text draw", () => {
  it("draws text at 180° upside down in the same box", () => {
    const { ctx, calls } = recorder()
    drawElement(ctx, text, noAssets, 1)
    const turn = calls.find((call) => call.name === "transform")
    expect(turn?.args).toEqual([-1, 0, -0, -1, 320, 430])
    const glyphs = calls.find((call) => call.name === "fillText")
    expect(glyphs?.args).toEqual(["hello", 100, 200])
    const reset = calls.filter((call) => call.name === "setTransform")
    expect(reset.at(-1)?.args).toEqual([{ a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 }])
  })

  it("draws plain text with no transform", () => {
    const { ctx, calls } = recorder()
    const { rotation: _, ...plain } = text
    drawElement(ctx, plain, noAssets, 1)
    expect(calls.some((call) => call.name === "transform")).toBe(false)
  })
})
