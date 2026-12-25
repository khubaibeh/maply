import { fontFor, textLines } from "../stage/raster/draw.ts"
import type { TextMeasure } from "./svgExport.ts"

export const browserMeasure = (): TextMeasure => {
  const ctx = new OffscreenCanvas(1, 1).getContext("2d")
  if (ctx === null) return { lines: (text) => text.split("\n"), ascent: 0.8 }
  ctx.font = fontFor(100)
  ctx.textBaseline = "top"
  const ascent = Math.abs(ctx.measureText("Hg").alphabeticBaseline) / 100
  return {
    lines: (text, width, fontSize) => {
      ctx.font = fontFor(fontSize)
      return textLines(ctx, text, width, fontSize)
    },
    ascent: ascent > 0 ? ascent : 0.8
  }
}
