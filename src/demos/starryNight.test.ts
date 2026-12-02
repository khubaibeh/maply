import { readFileSync } from "node:fs"
import { gunzipSync, gzipSync } from "node:zlib"
import { Effect } from "effect"
import { describe, expect, it } from "vitest"
import type { Element } from "../domain/model.ts"
import type { LoadedProject } from "../engine/document.ts"
import { endSlot } from "../domain/path/path.ts"
import { encodeShape, parseShape, repairShape } from "../transfer/shape.ts"
import { DemoError, demoHref, parseDemoLink, parseStarryNight } from "./starryNight.ts"

const shipped = new Uint8Array(readFileSync(new URL("./starry-night.bin", import.meta.url)))

const bytes = (data: Uint8Array): Uint8Array<ArrayBuffer> => new Uint8Array(data)

let decoded: Promise<LoadedProject> | null = null

const shippedProject = (): Promise<LoadedProject> => decoded ??= Effect.runPromise(parseStarryNight(bytes(shipped)))

const failure = async (packed: Uint8Array<ArrayBuffer>) => {
  const result = await Effect.runPromise(Effect.result(parseStarryNight(packed)))
  return result._tag === "Failure" ? result.failure : null
}

const inside = (element: Element, width: number, height: number): boolean => {
  if (element.type === "circle") return element.cx - element.r >= 0 && element.cy - element.r >= 0 && element.cx + element.r <= width && element.cy + element.r <= height
  if (element.type === "path") {
    const pad = element.strokeWidth / 2
    const { tags, coords } = element.path.records()
    for (let i = 0; i < tags.length; i++) {
      const slot = i * 6 + endSlot(tags[i]!) * 2
      const x = element.x + coords[slot]!
      const y = element.y + coords[slot + 1]!
      if (x - pad < -1 || y - pad < -1 || x + pad > width + 1 || y + pad > height + 1) return false
    }
    return true
  }
  return element.type === "rect" && element.x >= 0 && element.y >= 0 && element.x + element.width <= width && element.y + element.height <= height
}

describe("starry night demo", () => {
  it("builds 200,000 named shapes inside the canvas from the shipped file", async () => {
    const project = await shippedProject()
    const { width, height } = project.canvas
    expect(project.name).toBe("starry-night")
    expect([width, height]).toEqual([3200, 2528])
    expect(project.elements).toHaveLength(200_000)
    const types = { rect: 0, circle: 0, path: 0, text: 0, image: 0 }
    for (const element of project.elements) types[element.type]++
    expect(types.rect).toBe(7900)
    expect(types.text + types.image).toBe(0)
    expect(new Set(project.elements.map((element) => element.name)).size).toBe(200_000)
    expect(project.elements.filter((element) => !inside(element, width, height)).map((element) => element.name)).toEqual([])
  })

  it("keeps every sampled shape valid for the project file", async () => {
    const project = await shippedProject()
    for (let i = 0; i < project.elements.length; i += 97) {
      const { id: _, orderKey: __, ...shape } = project.elements[i]!
      const parsed = parseShape(JSON.parse(JSON.stringify(encodeShape(shape))))
      expect(parsed, shape.name).not.toBe(null)
      expect(repairShape(parsed!).repaired, shape.name).toBe(0)
    }
  })

  it("rejects bytes that are not a whole demo file", async () => {
    const raw = gunzipSync(shipped)
    const cases = [
      bytes(raw),
      bytes(gzipSync(Buffer.from("MPDX"))),
      bytes(gzipSync(raw.subarray(0, raw.length - 1))),
      bytes(gzipSync(Buffer.concat([raw, Buffer.from([0])])))
    ]
    for (const packed of cases) {
      const error = await failure(packed)
      expect(error).toBeInstanceOf(DemoError)
      expect(error?.reason).toBe("broken")
    }
  })

  it("reads and writes the demo flag in a link", () => {
    expect(parseDemoLink("?starry-night-demo=true")).toBe("starry-night")
    expect(parseDemoLink("?a=1&starry-night-demo=true")).toBe("starry-night")
    expect(parseDemoLink("?starry-night-demo=1")).toBe(null)
    expect(parseDemoLink("")).toBe(null)
    expect(demoHref("https://mappd.test/?a=1", "starry-night")).toBe("https://mappd.test/?a=1&starry-night-demo=true")
    expect(demoHref("https://mappd.test/?starry-night-demo=true&a=1", null)).toBe("https://mappd.test/?a=1")
    expect(demoHref("https://mappd.test/", null)).toBe("https://mappd.test/")
  })
})
