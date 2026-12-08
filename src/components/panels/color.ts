export interface Rgba {
  readonly r: number
  readonly g: number
  readonly b: number
  readonly a: number
}

export interface Hsva {
  readonly h: number
  readonly s: number
  readonly v: number
  readonly a: number
}

export type ColorMode = "hex" | "rgb" | "hsl"

export const swatchClass = "swatch relative w-[22px] h-[22px] p-0 border-0 rounded-md shadow-[inset_0_0_0_1px_var(--sw-edge),inset_0_1px_0_var(--sw-shine)] hover:not-disabled:[outline:1.5px_solid_var(--border-strong)] hover:not-disabled:outline-offset-2 aria-pressed:shadow-[inset_0_0_0_1px_var(--sw-edge),inset_0_1px_0_var(--sw-shine),0_1px_2px_var(--sw-lift)] aria-pressed:outline-none aria-pressed:after:content-[''] aria-pressed:after:absolute aria-pressed:after:inset-[-3px] aria-pressed:after:p-px aria-pressed:after:rounded-[9px] aria-pressed:after:[background:linear-gradient(180deg,var(--sw-ring-top),var(--sw-ring-bot))] aria-pressed:after:pointer-events-none aria-pressed:after:[-webkit-mask:linear-gradient(#000_0_0)_content-box,linear-gradient(#000_0_0)] aria-pressed:after:[-webkit-mask-composite:xor] aria-pressed:after:[mask-composite:exclude]"

export const swatches = [
  "#000000",
  "#111111",
  "#3d3d3d",
  "#707070",
  "#a3a3a3",
  "#d4d4d4",
  "#f0f0f0",
  "#ffffff",
  "#b3261e",
  "#c2410c",
  "#a16207",
  "#4d7c0f",
  "#0f766e",
  "#1d4ed8",
  "#6d28d9",
  "#be185d"
] as const

const clamp = (value: number, low: number, high: number): number => Math.min(high, Math.max(low, value))

const byte = (value: number): string => clamp(Math.round(value), 0, 255).toString(16).padStart(2, "0")

export const hexToRgba = (value: string): Rgba | null => {
  const match = /^#([0-9a-f]{6})([0-9a-f]{2})?$/i.exec(value.trim())
  if (match === null) return null
  const hex = match[1]!
  return {
    r: Number.parseInt(hex.slice(0, 2), 16),
    g: Number.parseInt(hex.slice(2, 4), 16),
    b: Number.parseInt(hex.slice(4, 6), 16),
    a: match[2] === undefined ? 1 : Number.parseInt(match[2], 16) / 255
  }
}

export const rgbaToHex = (color: Rgba): string => {
  const base = `#${byte(color.r)}${byte(color.g)}${byte(color.b)}`
  const alpha = clamp(Math.round(color.a * 255), 0, 255)
  return alpha === 255 ? base : `${base}${byte(alpha)}`
}

export const rgbToHsv = (color: Rgba): Hsva => {
  const r = color.r / 255
  const g = color.g / 255
  const b = color.b / 255
  const max = Math.max(r, g, b)
  const min = Math.min(r, g, b)
  const d = max - min
  let h = 0
  if (d > 0) {
    if (max === r) h = ((g - b) / d) % 6
    else if (max === g) h = (b - r) / d + 2
    else h = (r - g) / d + 4
    h *= 60
    if (h < 0) h += 360
  }
  return { h, s: max === 0 ? 0 : d / max, v: max, a: color.a }
}

export const hsvToRgb = (color: Hsva): Rgba => {
  const h = ((color.h % 360) + 360) % 360
  const c = color.v * color.s
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1))
  const m = color.v - c
  const [r, g, b] = h < 60 ? [c, x, 0] : h < 120 ? [x, c, 0] : h < 180 ? [0, c, x] : h < 240 ? [0, x, c] : h < 300 ? [x, 0, c] : [c, 0, x]
  return { r: (r + m) * 255, g: (g + m) * 255, b: (b + m) * 255, a: color.a }
}

export const hsvToHex = (color: Hsva): string => rgbaToHex(hsvToRgb(color))

const rgbToHsl = (color: Rgba): { readonly h: number; readonly s: number; readonly l: number } => {
  const hsv = rgbToHsv(color)
  const l = hsv.v * (1 - hsv.s / 2)
  const s = l === 0 || l === 1 ? 0 : (hsv.v - l) / Math.min(l, 1 - l)
  return { h: hsv.h, s, l }
}

const hslToRgb = (h: number, s: number, l: number, a: number): Rgba => {
  const v = l + s * Math.min(l, 1 - l)
  return hsvToRgb({ h, s: v === 0 ? 0 : 2 * (1 - l / v), v, a })
}

export const formatColor = (mode: ColorMode, color: Rgba): string => {
  if (mode === "hex") return rgbaToHex({ ...color, a: 1 }).slice(1)
  if (mode === "rgb") return `${Math.round(color.r)}, ${Math.round(color.g)}, ${Math.round(color.b)}`
  const hsl = rgbToHsl(color)
  return `${Math.round(hsl.h)}, ${Math.round(hsl.s * 100)}%, ${Math.round(hsl.l * 100)}%`
}

const numbers = (text: string): Array<number> | null => {
  const parts = text.split(/[\s,]+/).filter((part) => part !== "").map((part) => part.replace(/%$/, ""))
  if (parts.length !== 3) return null
  const values = parts.map(Number)
  return values.every(Number.isFinite) ? values : null
}

export const parseColorText = (mode: ColorMode, text: string, alpha: number): Rgba | null => {
  const raw = text.trim().toLowerCase()
  if (mode === "hex") {
    const short = raw.startsWith("#") ? raw.slice(1) : raw
    const hex = /^[0-9a-f]{3}$/.test(short) ? short.replace(/./g, (digit) => digit + digit) : short
    const color = /^[0-9a-f]{6}$/.test(hex) ? hexToRgba(`#${hex}`) : null
    return color === null ? null : { ...color, a: alpha }
  }
  const values = numbers(raw)
  if (values === null) return null
  const [first, second, third] = values as [number, number, number]
  if (mode === "rgb") {
    if (values.some((value) => value < 0 || value > 255)) return null
    return { r: first, g: second, b: third, a: alpha }
  }
  if (second < 0 || second > 100 || third < 0 || third > 100) return null
  return hslToRgb(first, second / 100, third / 100, alpha)
}

export const modeError: Record<ColorMode, string> = {
  hex: "Use 3 or 6 hex digits",
  rgb: "Use three numbers from 0 to 255",
  hsl: "Use a hue, then two numbers from 0 to 100"
}
