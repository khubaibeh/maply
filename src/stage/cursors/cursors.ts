import allScrollSvg from "./all-scroll.svg?raw"
import arrowHorSvg from "./arrow-hor.svg?raw"
import arrowOut1Svg from "./arrow-out-1.svg?raw"
import arrowOut2Svg from "./arrow-out-2.svg?raw"
import arrowVertSvg from "./arrow-vert.svg?raw"
import cursorPlusSvg from "./cursor-plus.svg?raw"
import cursorTextSvg from "./cursor-text.svg?raw"
import cursorSvg from "./cursor.svg?raw"
import handGrabbingSvg from "./hand-grabbing.svg?raw"
import handSvg from "./hand.svg?raw"
import penNibSvg from "./pen-nib.svg?raw"
import turnSvg from "./turn.svg?raw"

const cursorSize = 24
const oversample = 3

const sized = (svg: string, size: number): string =>
  svg.replace(/<svg\b([^>]*)>/, (_, attrs: string) => `<svg width="${size}" height="${size}"${attrs.replace(/\s(?:width|height)="[^"]*"/g, "")}>`)

const dataUrl = (svg: string, size: number): string => `url("data:image/svg+xml;utf8,${encodeURIComponent(sized(svg, size))}")`

const url = (svg: string, hotspotX: number, hotspotY: number, fallback = "auto"): string =>
  `-webkit-image-set(${dataUrl(svg, cursorSize * oversample)} ${oversample}x) ${hotspotX} ${hotspotY}, ${fallback}`

const badged = (svg: string, badge: string): string => svg.replace(/<\/svg>\s*$/, `${badge}</svg>`)

const flipped = (svg: string, transform: string): string =>
  svg.replace(/(<svg\b[^>]*>)([\s\S]*)(<\/svg>\s*)$/, (_, open: string, body: string, close: string) => `${open}<g transform="${transform}">${body}</g>${close}`)

const ring = `<circle cx="206" cy="206" r="34" fill="white" stroke="black" stroke-width="16"/>`
const slash = `<path d="M166 246L246 166" stroke="white" stroke-width="40" stroke-linecap="round"/><path d="M166 246L246 166" stroke="black" stroke-width="18" stroke-linecap="round"/>`
const caret = `<path d="M166 236L206 186L246 236" fill="none" stroke="white" stroke-width="40" stroke-linejoin="round"/><path d="M166 236L206 186L246 236" fill="none" stroke="black" stroke-width="18" stroke-linejoin="round"/>`

export const canvasCursor = {
  default: url(cursorSvg, 5, 1, "default"),
  plus: url(cursorPlusSvg, 10, 10, "crosshair"),
  pen: url(penNibSvg, 0, 0, "crosshair"),
  penClose: url(badged(penNibSvg, ring), 0, 0, "pointer"),
  penContinue: url(badged(penNibSvg, slash), 0, 0, "pointer"),
  penLast: url(badged(penNibSvg, caret), 0, 0, "move"),
  text: url(cursorTextSvg, 10, 10, "text"),
  hand: url(handSvg, 10, 8, "grab"),
  grabbing: url(handGrabbingSvg, 10, 10, "grabbing"),
  allScroll: url(allScrollSvg, 10, 10, "all-scroll"),
  resizeHorizontal: url(arrowHorSvg, 10, 10, "ew-resize"),
  resizeVertical: url(arrowVertSvg, 10, 10, "ns-resize"),
  resizeDiagonalDown: url(arrowOut1Svg, 10, 10, "nwse-resize"),
  resizeDiagonalUp: url(arrowOut2Svg, 10, 10, "nesw-resize"),
  turnNw: url(turnSvg, 10, 10, "alias"),
  turnNe: url(flipped(turnSvg, "matrix(-1 0 0 1 200 0)"), 10, 10, "alias"),
  turnSw: url(flipped(turnSvg, "matrix(1 0 0 -1 0 200)"), 10, 10, "alias"),
  turnSe: url(flipped(turnSvg, "matrix(-1 0 0 -1 200 200)"), 10, 10, "alias")
} as const

export type Side = "n" | "s" | "e" | "w" | "nw" | "ne" | "sw" | "se"

export const resizeCursor = (side: Side): string => {
  if (side === "e" || side === "w") return canvasCursor.resizeHorizontal
  if (side === "n" || side === "s") return canvasCursor.resizeVertical
  if (side === "nw" || side === "se") return canvasCursor.resizeDiagonalDown
  return canvasCursor.resizeDiagonalUp
}

export const turnCursor = (dx: number, dy: number): string =>
  dy < 0 ? (dx < 0 ? canvasCursor.turnNw : canvasCursor.turnNe) : dx < 0 ? canvasCursor.turnSw : canvasCursor.turnSe

const cssNames: Record<keyof typeof canvasCursor, string> = {
  default: "--cursor-default",
  plus: "--cursor-plus",
  pen: "--cursor-pen",
  penClose: "--cursor-pen-close",
  penContinue: "--cursor-pen-continue",
  penLast: "--cursor-pen-last",
  text: "--cursor-text",
  hand: "--cursor-hand",
  grabbing: "--cursor-grabbing",
  allScroll: "--cursor-all-scroll",
  resizeHorizontal: "--cursor-ew",
  resizeVertical: "--cursor-ns",
  resizeDiagonalDown: "--cursor-nwse",
  resizeDiagonalUp: "--cursor-nesw",
  turnNw: "--cursor-turn-nw",
  turnNe: "--cursor-turn-ne",
  turnSw: "--cursor-turn-sw",
  turnSe: "--cursor-turn-se"
}

export const installCursors = (root: HTMLElement): void => {
  for (const key of Object.keys(cssNames) as Array<keyof typeof canvasCursor>) root.style.setProperty(cssNames[key], canvasCursor[key])
}
