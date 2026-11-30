import { expect, it } from "vitest"
import { frameLabelText } from "./frameLabel.ts"

it("names the frame with its whole size", () => {
  expect(frameLabelText({ x: 0, y: 0, width: 1920, height: 1080.4 })).toBe("Canvas · 1920 × 1080")
})
