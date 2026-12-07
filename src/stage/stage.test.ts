import { describe, expect, it } from "vitest"
import { paintBounds } from "../domain/geometry.ts"
import type { Element } from "../domain/model.ts"
import { PathBuilder } from "../domain/path/path.ts"
import { makeElements, random } from "../domain/demo.ts"
import { fromPlain, toPlain } from "./raster/draw.ts"
import { RasterScene } from "./raster/scene.ts"

describe("raster scene", () => {
  const elements = makeElements(4000, 11)

  it("matches a full scan and keeps paint order", () => {
    const scene = new RasterScene()
    for (const element of elements) scene.put(fromPlain(toPlain(element)))
    const rand = random(5)
    const box = new Float64Array(4)
    for (let round = 0; round < 40; round++) {
      const x = rand() * 10_000
      const y = rand() * 10_000
      const w = rand() * 3000
      const h = rand() * 3000
      const hits = scene.query(x, y, x + w, y + h, []).map((i) => scene.at(i).id)
      const expected = elements
        .filter((element) => {
          paintBounds(element, box, 0)
          return box[0]! <= x + w && box[2]! >= x && box[1]! <= y + h && box[3]! >= y
        })
        .sort((a, b) => (a.orderKey < b.orderKey ? -1 : a.orderKey > b.orderKey ? 1 : 0))
        .map((element) => element.id)
      expect(hits).toEqual(expected)
    }
  })
})

describe("worker copy", () => {
  it("keeps chunk ids, versions and meta through the plain form", () => {
    const path = new PathBuilder().moveTo(0, 0, "smooth").cubicTo(1, 2, 3, 4, 5, 6, "symmetric").close().build()
    const element: Element = {
      id: "p",
      name: "p",
      orderKey: "a0",
      locked: false,
      visible: true,
      type: "path",
      x: 0,
      y: 0,
      path,
      closed: true,
      fill: "#000000",
      stroke: "none",
      strokeWidth: 1,
      bindable: true
    }
    const back = fromPlain(structuredClone(toPlain(element)))
    if (back.type !== "path") throw new Error("not a path")
    expect(back.path.chunks[0]!.id).toBe(path.chunks[0]!.id)
    expect(back.path.chunks[0]!.version).toBe(path.chunks[0]!.version)
    expect(Array.from(back.path.chunks[0]!.meta!)).toEqual(Array.from(path.chunks[0]!.meta!))
  })
})
