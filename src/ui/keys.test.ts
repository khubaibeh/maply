import { describe, expect, it } from "vitest"
import { comboLabel, comboParts, shortcutGroups } from "./keys.ts"

const row = (label: string) => shortcutGroups.flatMap((group) => group.rows).find((item) => item.label === label)

describe("help rows", () => {
  it("lists Enter or double-click for edits", () => {
    const edit = row("Edit text, points or crop")!
    expect(comboParts(edit)).toEqual(["↵", null, "Double-click"])
    expect(comboLabel(edit)).toBe("↵ or Double-click")
  })

  it("lists the axis lock", () => {
    expect(row("Lock to one axis while moving")?.keys.at(-1)).toBe("drag")
  })
})
