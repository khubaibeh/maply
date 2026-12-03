import { Effect } from "effect"
import { describe, expect, it } from "vitest"
import { makeElements } from "../domain/demo.ts"
import type { Element } from "../domain/model.ts"
import { sha256, type StoredImage } from "./projectFile.ts"
import { encodeShape, type Shape } from "./shape.ts"
import { idProblemNames, type SvgInput, type TextMeasure, writeSvg } from "./svgExport.ts"
import { parseSvg } from "./svgImport.ts"

const measure: TextMeasure = { lines: (text) => text.split("\n"), ascent: 0.8 }

const png = (): Uint8Array<ArrayBuffer> => {
  const bytes = new Uint8Array(33)
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 0, 0, 0, 20, 0, 0, 0, 10])
  return bytes
}

const base = { id: "x", orderKey: "a0", locked: false, visible: true }

const extras = (hash: string): Array<Element> => [
  {
    ...base,
    name: "note 1",
    type: "text",
    x: 3,
    y: 4,
    width: 120,
    height: 50,
    text: "a & <b> \"q\"\n\ttab\r\u0001 \\x \ud800",
    fontSize: 16,
    fill: "#112233",
    bindable: false
  },
  { ...base, name: "empty", type: "text", x: 0, y: 0, width: 10, height: 10, text: "", fontSize: 12, fill: "none", bindable: false },
  {
    ...base,
    name: "photo",
    type: "image",
    locked: true,
    x: 10,
    y: 10,
    width: 40,
    height: 20,
    assetId: hash,
    crop: { x: 0.25, y: 0.5, width: 0.001, height: 0.5 },
    bindable: false
  },
  {
    ...base,
    name: "lost",
    type: "image",
    x: 10,
    y: 10,
    width: 40,
    height: 20,
    assetId: null,
    crop: { x: 0, y: 0, width: 1, height: 1 },
    bindable: false
  },
  { ...base, name: "photo", type: "rect", x: 1, y: 1, width: 0, height: 9, fill: "none", stroke: "#000000", strokeWidth: 2, bindable: true },
  { ...base, name: "hidden", visible: false, type: "rect", x: 1, y: 1, width: 5, height: 9, fill: "none", stroke: "none", strokeWidth: 0, bindable: false }
]

const input = (shapes: ReadonlyArray<Shape>): SvgInput => ({
  name: "Plan \"B\" \\ <1>",
  canvas: { x: 0, y: 0, width: 800, height: 600, color: "#fafafa" },
  shapes,
  area: { x: -10, y: -10, width: 900, height: 700 },
  background: "canvas"
})

const svgText = (shapes: ReadonlyArray<Shape>, images: ReadonlyArray<StoredImage>) =>
  writeSvg(input(shapes), images, measure).pipe(Effect.flatMap((blob) => Effect.promise(() => blob.text())))

const parse = (text: string) => parseSvg(new TextEncoder().encode(text), () => Effect.succeed(false))

const failure = async (text: string): Promise<string> => {
  const result = await Effect.runPromise(Effect.result(parse(text)))
  return result._tag === "Failure" && "reason" in result.failure ? result.failure.reason : "ok"
}

describe("mappd svg", () => {
  it("reads back every visible shape exactly", async () => {
    const bytes = png()
    const hash = await Effect.runPromise(sha256(bytes))
    const shapes = [...makeElements(300, 3), ...extras(hash)]
    const text = await Effect.runPromise(svgText(shapes, [{ hash, type: "image/png", bytes }]))
    const out = await Effect.runPromise(parse(text))
    expect(out.name).toBe("Plan \"B\" \\ <1>")
    expect(out.canvas).toEqual(input([]).canvas)
    expect(out.images.map((image) => image.hash)).toEqual([hash])
    expect(out.repaired).toBe(0)
    expect(out.shapes.map(encodeShape)).toEqual(shapes.filter((shape) => shape.visible).map(encodeShape))
    expect(text).toContain("viewBox=\"5 5 1 5\"")
    expect(text).toContain("data-mappd-role=\"stroke-line\"")
    expect(text).not.toContain("hidden")
  })

  it("writes and reads back the angle of rects, lines, texts and images", async () => {
    const bytes = png()
    const hash = await Effect.runPromise(sha256(bytes))
    const shapes = extras(hash).map((shape) => shape.type === "circle" || shape.type === "path" ? shape : { ...shape, rotation: 33.5 } as Element)
    const text = await Effect.runPromise(svgText(shapes, [{ hash, type: "image/png", bytes }]))
    expect(text).toContain("transform=\"rotate(33.5 63 29)\"")
    expect(text.match(/rotate\(/g)!.length).toBe(6)
    const out = await Effect.runPromise(parse(text))
    expect(out.shapes.map(encodeShape)).toEqual(shapes.filter((shape) => shape.visible).map(encodeShape))
    expect(await failure(text.replace("rotate(33.5 63 29)", "rotate(33.5 60 29)"))).toBe("changed")
    expect(await failure(text.replace("rotate(33.5 63 29)", "matrix(1 0 0 1 0 0)"))).toBe("changed")
  })

  it("tells a foreign svg from a changed one", async () => {
    const text = await Effect.runPromise(svgText(makeElements(5, 1), []))
    expect(await failure("<svg xmlns=\"http://www.w3.org/2000/svg\"><rect width=\"1\" height=\"1\"/></svg>")).toBe("foreign")
    expect(await failure("not xml")).toBe("foreign")
    expect(await failure(text.replace("data-mappd-format=\"1\"", "data-mappd-format=\"2\""))).toBe("newer")
    expect(await failure(text.replace("</svg>", "<script>alert(1)</script></svg>"))).toBe("changed")
    expect(await failure(text.replace(" fill=\"", " onclick=\"x\" fill=\""))).toBe("changed")
    expect(await failure(text.replace(/ x="([0-9.]+)"/, " x=\"$1.0\""))).toBe("changed")
    expect(await failure(text.replace("<?xml", "<!DOCTYPE svg [<!ENTITY a \"b\">]><?xml"))).toBe("foreign")
    expect(await failure(text)).toBe("ok")
  })

  it("rejects an image that is not inline data or does not match its hash", async () => {
    const bytes = png()
    const hash = await Effect.runPromise(sha256(bytes))
    const text = await Effect.runPromise(svgText(extras(hash).slice(2, 3), [{ hash, type: "image/png", bytes }]))
    expect(await failure(text)).toBe("ok")
    expect(await failure(text.replace(/href="data:[^"]*"/, "href=\"https://example.com/a.png\""))).toBe("changed")
    expect(await failure(text.replace(`mappd-img-${hash}"`, `mappd-img-${"0".repeat(64)}"`))).toBe("changed")
  })

  it("gives error-free bindable shapes their name as id and keeps hidden bindable shapes", async () => {
    const rect = (name: string, extra: Partial<Extract<Element, { type: "rect" }>> = {}): Element =>
      ({ ...base, name, type: "rect", x: 1, y: 2, width: 3, height: 4, fill: "#000000", stroke: "none", strokeWidth: 0, bindable: true, ...extra })
    const shapes: Array<Element> = [
      rect("door_1"),
      rect("dup"),
      rect("dup"),
      rect("gate", { visible: false }),
      rect("ghost", { visible: false, bindable: false }),
      rect("bad name"),
      rect("mappd-x"),
      rect("zone&1"),
      rect("loose", { bindable: false }),
      { ...base, name: "label", type: "text", x: 0, y: 0, width: 10, height: 10, text: "", fontSize: 12, fill: "none", bindable: false }
    ]
    const text = await Effect.runPromise(svgText(shapes, []))
    expect(text).toContain("<rect id=\"door_1\"")
    expect(text).toContain("<rect id=\"gate\"")
    expect(text).toContain("display=\"none\"")
    expect(text).toContain("<rect id=\"zone&amp;1\"")
    expect(text.match(/data-name="dup"/g)!.length).toBe(2)
    expect(text).toContain("<rect data-name=\"bad name\"")
    expect(text).toContain("<rect data-name=\"mappd-x\"")
    expect(text).toContain("<rect data-name=\"loose\"")
    expect(text).toContain("<text data-name=\"label\"")
    expect(text).not.toContain("ghost")
    expect(text).not.toContain("mappd-shape-")
    const out = await Effect.runPromise(parse(text))
    expect(out.shapes.map(encodeShape)).toEqual(shapes.filter((shape) => shape.name !== "ghost").map(encodeShape))
    expect(await failure(text.replace("<rect id=\"door_1\"", "<rect id=\"door_1\" data-name=\"x\""))).toBe("changed")
    expect(await failure(text.replace("<rect id=\"door_1\"", "<rect"))).toBe("changed")
    expect(await failure(text.replace("<rect id=\"door_1\"", "<rect id=\"door 1\""))).toBe("changed")
    expect(await failure(text.replace("<rect data-name=\"loose\"", "<rect id=\"mappd-shape-7\" data-name=\"loose\""))).toBe("ok")
    expect(await failure(text.replace("display=\"none\"", "display=\"block\""))).toBe("changed")
  })

  it("keeps names with only notes, such as 101, as ids and counts the names that get none", async () => {
    const rect = (name: string, extra: Partial<Extract<Element, { type: "rect" }>> = {}): Element =>
      ({ ...base, name, type: "rect", x: 1, y: 2, width: 3, height: 4, fill: "#000000", stroke: "none", strokeWidth: 0, bindable: true, ...extra })
    const shapes: Array<Element> = [
      rect("101"),
      rect("-edge"),
      rect("a.b"),
      rect("dup"),
      rect("dup", { visible: false }),
      rect("two words"),
      rect(""),
      rect("mappd-x"),
      rect("off name", { bindable: false }),
      rect("gone", { visible: false, bindable: false })
    ]
    const text = await Effect.runPromise(svgText(shapes, []))
    expect(text).toContain("<rect id=\"101\"")
    expect(text).toContain("<rect id=\"-edge\"")
    expect(text).toContain("<rect id=\"a.b\"")
    expect(idProblemNames(shapes)).toEqual([
      { name: "dup", count: 2 },
      { name: "two words", count: 1 },
      { name: "", count: 1 },
      { name: "mappd-x", count: 1 }
    ])
    const out = await Effect.runPromise(parse(text))
    expect(out.shapes.map((shape) => shape.name)).toEqual(["101", "-edge", "a.b", "dup", "dup", "two words", "", "mappd-x", "off name"])
  })
})
