import type { Element } from "../../domain/model.ts"
import { PathChunk, PathData } from "../../domain/path/path.ts"
import { cosSin } from "../../domain/rotation.ts"

export type Context2D = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D

export interface Assets {
  image(id: string): CanvasImageSource | null
  size(id: string): { readonly width: number; readonly height: number } | null
}

export const noAssets: Assets = { image: () => null, size: () => null }

export interface PlainChunk {
  readonly id: number
  readonly version: number
  readonly tags: Uint8Array
  readonly coords: Float64Array
  readonly meta: Uint8Array | null
}

export type PlainElement =
  | Exclude<Element, { readonly type: "path" }>
  | (Omit<Extract<Element, { readonly type: "path" }>, "path"> & { readonly path: ReadonlyArray<PlainChunk> })

export const toPlain = (element: Element): PlainElement => {
  if (element.type !== "path") return element
  return {
    ...element,
    path: element.path.chunks.map((chunk) => ({
      id: chunk.id,
      version: chunk.version,
      tags: chunk.tags,
      coords: chunk.coords,
      meta: chunk.meta
    }))
  }
}

export const fromPlain = (plain: PlainElement): Element => {
  if (plain.type !== "path") return plain
  return {
    ...plain,
    path: new PathData(plain.path.map((chunk) => new PathChunk(chunk.id, chunk.version, chunk.tags, chunk.coords, chunk.meta)))
  }
}

const tracePath = (ctx: Context2D, path: PathData, ox: number, oy: number): void => {
  for (const chunk of path.chunks) {
    const tags = chunk.tags
    const c = chunk.coords
    for (let i = 0; i < tags.length; i++) {
      const o = i * 6
      switch (tags[i]) {
        case 0:
          ctx.moveTo(ox + c[o]!, oy + c[o + 1]!)
          break
        case 1:
          ctx.lineTo(ox + c[o]!, oy + c[o + 1]!)
          break
        case 2:
          ctx.bezierCurveTo(ox + c[o]!, oy + c[o + 1]!, ox + c[o + 2]!, oy + c[o + 3]!, ox + c[o + 4]!, oy + c[o + 5]!)
          break
        case 3:
          ctx.quadraticCurveTo(ox + c[o]!, oy + c[o + 1]!, ox + c[o + 2]!, oy + c[o + 3]!)
          break
        case 4:
          ctx.closePath()
          break
      }
    }
  }
}

const lineCache = new Map<string, ReadonlyArray<string>>()

export interface TextMeter {
  measureText(text: string): { readonly width: number }
}

export const textLines = (ctx: TextMeter, text: string, width: number, fontSize: number): ReadonlyArray<string> => {
  const key = `${fontSize}\u0000${Math.round(width)}\u0000${text}`
  const cached = lineCache.get(key)
  if (cached !== undefined) return cached
  const lines: Array<string> = []
  for (const paragraph of text.split("\n")) {
    const words = paragraph.split(" ")
    let line = ""
    for (const word of words) {
      const next = line === "" ? word : `${line} ${word}`
      if (line !== "" && ctx.measureText(next).width > width) {
        lines.push(line)
        line = word
      } else line = next
    }
    lines.push(line)
  }
  if (lineCache.size > 2000) lineCache.clear()
  lineCache.set(key, lines)
  return lines
}

export const fontFor = (fontSize: number): string => `${fontSize}px system-ui, sans-serif`

const pen = { ctx: null as Context2D | null, fill: "", stroke: "", width: -1, round: false }

export const beginDraw = (ctx: Context2D): void => {
  pen.ctx = ctx
  pen.fill = ""
  pen.stroke = ""
  pen.width = -1
  pen.round = false
  ctx.lineJoin = "miter"
  ctx.lineCap = "butt"
}

export const setFill = (ctx: Context2D, value: string): void => {
  if (pen.ctx !== ctx) beginDraw(ctx)
  if (pen.fill === value) return
  ctx.fillStyle = value
  pen.fill = value
}

const setStroke = (ctx: Context2D, value: string, width: number, round: boolean): void => {
  if (pen.ctx !== ctx) beginDraw(ctx)
  if (pen.stroke !== value) {
    ctx.strokeStyle = value
    pen.stroke = value
  }
  if (pen.width !== width) {
    ctx.lineWidth = width
    pen.width = width
  }
  if (pen.round !== round) {
    ctx.lineJoin = round ? "round" : "miter"
    ctx.lineCap = round ? "round" : "butt"
    pen.round = round
  }
}

export const turnContext = (ctx: Context2D, element: Element): DOMMatrix | null => {
  if (element.type === "circle" || element.type === "path" || element.rotation === undefined) return null
  const base = ctx.getTransform()
  const [c, s] = cosSin(element.rotation)
  const cx = element.x + element.width / 2
  const cy = element.y + element.height / 2
  ctx.transform(c, s, -s, c, cx - c * cx + s * cy, cy - s * cx - c * cy)
  return base
}

interface Turn {
  readonly c: number
  readonly s: number
  readonly px: number
  readonly py: number
}

const turnedMove = (ctx: Context2D, turn: Turn, x: number, y: number): void => {
  ctx.moveTo(turn.px + turn.c * (x - turn.px) - turn.s * (y - turn.py), turn.py + turn.s * (x - turn.px) + turn.c * (y - turn.py))
}

const turnedLine = (ctx: Context2D, turn: Turn, x: number, y: number): void => {
  ctx.lineTo(turn.px + turn.c * (x - turn.px) - turn.s * (y - turn.py), turn.py + turn.s * (x - turn.px) + turn.c * (y - turn.py))
}

const turnedBox = (ctx: Context2D, turn: Turn, x: number, y: number, width: number, height: number): void => {
  ctx.beginPath()
  turnedMove(ctx, turn, x, y)
  turnedLine(ctx, turn, x + width, y)
  turnedLine(ctx, turn, x + width, y + height)
  turnedLine(ctx, turn, x, y + height)
  ctx.closePath()
}

const drawTurnedFlat = (ctx: Context2D, element: Element, assets: Assets, scale: number): boolean => {
  if (element.type === "circle" || element.type === "path" || element.rotation === undefined) return false
  const flat = element.type === "rect" ||
    (element.type === "text" && element.fontSize * scale < 3) ||
    (element.type === "image" && (element.assetId === null || assets.image(element.assetId) === null || assets.size(element.assetId) === null))
  if (!flat) return false
  const [c, s] = cosSin(element.rotation)
  const turn = { c, s, px: element.x + element.width / 2, py: element.y + element.height / 2 }
  if (element.type === "rect") {
    turnedBox(ctx, turn, element.x, element.y, element.width, element.height)
    if (element.fill !== "none") {
      setFill(ctx, element.fill)
      ctx.fill()
    }
    if (element.stroke !== "none" && element.strokeWidth > 0) {
      setStroke(ctx, element.stroke, element.strokeWidth, false)
      ctx.stroke()
    }
    return true
  }
  if (element.type === "text") {
    if (element.text === "" || element.fill === "none") return true
    setFill(ctx, element.fill)
    turnedBox(ctx, turn, element.x, element.y + element.fontSize * 0.3, element.width, Math.min(element.height, element.fontSize * 0.55))
    ctx.globalAlpha = 0.18
    ctx.fill()
    ctx.globalAlpha = 1
    return true
  }
  turnedBox(ctx, turn, element.x, element.y, element.width, element.height)
  setFill(ctx, "#d8dbe2")
  ctx.fill()
  setStroke(ctx, "#9aa0ac", 1 / scale, false)
  ctx.beginPath()
  turnedMove(ctx, turn, element.x, element.y)
  turnedLine(ctx, turn, element.x + element.width, element.y + element.height)
  turnedMove(ctx, turn, element.x + element.width, element.y)
  turnedLine(ctx, turn, element.x, element.y + element.height)
  ctx.stroke()
  return true
}

export const drawElement = (ctx: Context2D, element: Element, assets: Assets, scale: number): void => {
  if (!element.visible) return
  if (drawTurnedFlat(ctx, element, assets, scale)) return
  const base = turnContext(ctx, element)
  if (base === null) {
    drawPlain(ctx, element, assets, scale)
    return
  }
  const smoothing = ctx.imageSmoothingQuality
  if (element.type === "image") ctx.imageSmoothingQuality = "high"
  drawPlain(ctx, element, assets, scale)
  if (element.type === "image") ctx.imageSmoothingQuality = smoothing
  ctx.setTransform(base)
}

const drawPlain = (ctx: Context2D, element: Element, assets: Assets, scale: number): void => {
  switch (element.type) {
    case "rect": {
      if (element.fill !== "none") {
        setFill(ctx, element.fill)
        ctx.fillRect(element.x, element.y, element.width, element.height)
      }
      if (element.stroke !== "none" && element.strokeWidth > 0) {
        setStroke(ctx, element.stroke, element.strokeWidth, false)
        ctx.strokeRect(element.x, element.y, element.width, element.height)
      }
      return
    }
    case "circle": {
      ctx.beginPath()
      ctx.arc(element.cx, element.cy, element.r, 0, Math.PI * 2)
      if (element.fill !== "none") {
        setFill(ctx, element.fill)
        ctx.fill()
      }
      if (element.stroke !== "none" && element.strokeWidth > 0) {
        setStroke(ctx, element.stroke, element.strokeWidth, false)
        ctx.stroke()
      }
      return
    }
    case "path": {
      ctx.beginPath()
      tracePath(ctx, element.path, element.x, element.y)
      if (element.closed) ctx.closePath()
      if (element.fill !== "none") {
        setFill(ctx, element.fill)
        ctx.fill("evenodd")
      }
      if (element.stroke !== "none" && element.strokeWidth > 0) {
        setStroke(ctx, element.stroke, element.strokeWidth, true)
        ctx.stroke()
      }
      return
    }
    case "text": {
      if (element.text === "" || element.fill === "none") return
      setFill(ctx, element.fill)
      if (element.fontSize * scale < 3) {
        ctx.globalAlpha = 0.18
        ctx.fillRect(element.x, element.y + element.fontSize * 0.3, element.width, Math.min(element.height, element.fontSize * 0.55))
        ctx.globalAlpha = 1
        return
      }
      ctx.save()
      ctx.beginPath()
      ctx.rect(element.x, element.y, element.width, element.height)
      ctx.clip()
      ctx.font = fontFor(element.fontSize)
      ctx.textBaseline = "top"
      const lines = textLines(ctx, element.text, element.width, element.fontSize)
      const step = element.fontSize * 1.25
      for (let i = 0; i < lines.length; i++) {
        const y = element.y + i * step
        if (y > element.y + element.height) break
        ctx.fillText(lines[i]!, element.x, y)
      }
      ctx.restore()
      return
    }
    case "image": {
      const source = element.assetId === null ? null : assets.image(element.assetId)
      const size = element.assetId === null ? null : assets.size(element.assetId)
      if (source === null || size === null) {
        setFill(ctx, "#d8dbe2")
        ctx.fillRect(element.x, element.y, element.width, element.height)
        setStroke(ctx, "#9aa0ac", 1 / scale, false)
        ctx.beginPath()
        ctx.moveTo(element.x, element.y)
        ctx.lineTo(element.x + element.width, element.y + element.height)
        ctx.moveTo(element.x + element.width, element.y)
        ctx.lineTo(element.x, element.y + element.height)
        ctx.stroke()
        return
      }
      const crop = element.crop
      ctx.drawImage(
        source,
        crop.x * size.width,
        crop.y * size.height,
        Math.max(1, crop.width * size.width),
        Math.max(1, crop.height * size.height),
        element.x,
        element.y,
        element.width,
        element.height
      )
      return
    }
  }
}
