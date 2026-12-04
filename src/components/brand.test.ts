import { describe, expect, it } from "vitest"
import { markIcon, tabIcon, tintOf } from "./brand.ts"

const svgOf = (icon: string) => decodeURIComponent(icon.slice(icon.indexOf(",") + 1))

describe("brand", () => {
  it("keeps pink with no project and one colour per project id", () => {
    expect(tintOf(null)).toBe("#f266a3")
    expect(tintOf("p-41")).toBe(tintOf("p-41"))
    const tints = new Set(Array.from({ length: 40 }, (_, i) => tintOf(`project-${i}`)))
    expect(tints.size).toBe(7)
  })

  it("draws a solid sticker for edit and a faded one for read", () => {
    const edit = svgOf(markIcon("p-41", "edit"))
    const read = svgOf(markIcon("p-41", "read"))
    expect(edit).toContain(`fill="${tintOf("p-41")}"`)
    expect(edit).toContain(`<rect width="512" height="512" rx="128" fill="#fff"/>`)
    expect(edit).not.toContain("fill-opacity")
    expect(read).toContain(`fill-opacity="0.28"`)
  })

  it("tilts the tab icon and gives it a shadow around the same sticker", () => {
    const tab = svgOf(tabIcon("p-41", "edit"))
    const mark = svgOf(markIcon("p-41", "edit"))
    expect(tab).toContain("rotate(-8)")
    expect(tab).toContain(`fill="#000" fill-opacity="0.3"`)
    expect(tab).toContain(mark.slice(mark.indexOf(">") + 1, mark.lastIndexOf("</svg>")))
  })
})
