import { describe, expect, it } from "vitest"
import { makeElements } from "../../domain/demo.ts"
import { translation } from "../../domain/geometry.ts"
import type { Element, Id } from "../../domain/model.ts"
import { RasterScene } from "./scene.ts"

const sceneOf = (elements: Iterable<Element>): RasterScene => {
  const scene = new RasterScene()
  for (const element of elements) scene.put(element)
  return scene
}

const rects: ReadonlyArray<readonly [number, number, number, number]> = [
  [-1e6, -1e6, 1e6, 1e6],
  [0, 0, 512, 512],
  [1000, 2000, 1800, 2600],
  [4096, 4096, 4097, 4097],
  [-50, 9000, 3000, 12_000],
  [7777, 123, 9999, 5000]
]

const idsIn = (scene: RasterScene, rect: readonly [number, number, number, number]): Array<Id> =>
  scene.query(rect[0], rect[1], rect[2], rect[3], []).map((i) => scene.at(i).id)

const expectSameAsFresh = (scene: RasterScene): void => {
  const fresh = sceneOf(scene.byId.values())
  for (const rect of rects) expect(idsIn(scene, rect)).toEqual(idsIn(fresh, rect))
  const order: Array<Id> = []
  const want: Array<Id> = []
  for (let i = 0; i < scene.size; i++) {
    order.push(scene.at(i).id)
    want.push(fresh.at(i).id)
    expect(scene.at(i)).toBe(fresh.at(i))
  }
  expect(order).toEqual(want)
  expect(Array.from(scene.sceneBounds())).toEqual(Array.from(fresh.sceneBounds()))
}

const edgeIds = (scene: RasterScene): Array<Id> => {
  const bounds = Array.from(scene.sceneBounds())
  return idsIn(scene, [bounds[0]!, bounds[1]!, bounds[0]!, bounds[3]!])
}

describe("raster scene patches", () => {
  it("moves a block and undoes it without a rebuild and matches a fresh scene", () => {
    const elements = makeElements(4000, 7)
    const scene = sceneOf(elements)
    expectSameAsFresh(scene)
    const block = elements.slice(0, 1500).map((element) => element.id)
    const rebuilds = scene.counts.rebuilds
    scene.transform(block, translation(37.25, -812.5))
    expectSameAsFresh(scene)
    scene.transform(block, translation(-37.25, 812.5))
    expectSameAsFresh(scene)
    expect(scene.counts.rebuilds).toBe(rebuilds)
    expect(scene.counts.patches).toBe(2)
  })

  it("keeps the scene bounds when an edge element moves in, moves out and hides", () => {
    const elements = makeElements(3000, 8)
    const scene = sceneOf(elements)
    scene.sceneBounds()
    const left = edgeIds(scene)
    expect(left.length).toBeGreaterThan(0)
    scene.transform(left, translation(2000, 0))
    expectSameAsFresh(scene)
    scene.transform(left, translation(-50_000, 3000))
    expectSameAsFresh(scene)
    const element = scene.byId.get(left[0]!)!
    scene.put({ ...element, visible: false })
    expectSameAsFresh(scene)
    scene.put({ ...element, visible: true, name: "renamed" })
    expectSameAsFresh(scene)
    expect(scene.counts.rebuilds).toBe(1)
  })

  it("moves an element that spans many cells", () => {
    const elements: Array<Element> = [
      ...makeElements(500, 9),
      {
        id: "wide",
        orderKey: "zz",
        name: "wide",
        type: "rect",
        x: -4000,
        y: -4000,
        width: 20_000,
        height: 20_000,
        fill: "#000000",
        stroke: "none",
        strokeWidth: 1,
        locked: false,
        visible: true,
        bindable: true
      }
    ]
    const scene = sceneOf(elements)
    scene.sceneBounds()
    scene.transform(["wide"], translation(9000, 9000))
    expectSameAsFresh(scene)
    scene.put({ ...scene.byId.get("wide")! as Extract<Element, { type: "rect" }>, width: 40, height: 40 })
    expectSameAsFresh(scene)
    expect(scene.counts.rebuilds).toBe(1)
  })

  it("rebuilds for adds, removes, reorders and large patches", () => {
    const elements = makeElements(1000, 10)
    const scene = sceneOf(elements)
    scene.sceneBounds()
    let rebuilds = scene.counts.rebuilds
    scene.put({ ...elements[3]!, orderKey: "zzz" })
    expectSameAsFresh(scene)
    expect(scene.counts.rebuilds).toBe(rebuilds + 1)
    rebuilds = scene.counts.rebuilds
    scene.remove(elements[4]!.id)
    expectSameAsFresh(scene)
    expect(scene.counts.rebuilds).toBe(rebuilds + 1)
    rebuilds = scene.counts.rebuilds
    scene.put({ ...elements[5]!, id: "fresh" })
    expectSameAsFresh(scene)
    expect(scene.counts.rebuilds).toBe(rebuilds + 1)
    rebuilds = scene.counts.rebuilds
    scene.transform(Array.from(scene.byId.keys()).slice(0, 800), translation(5, 5))
    expectSameAsFresh(scene)
    expect(scene.counts.rebuilds).toBe(rebuilds + 1)
  })
})
