export type ImageType = "image/png" | "image/jpeg" | "image/gif" | "image/webp" | "image/svg+xml"

export interface ImageHeader {
  readonly type: ImageType
  readonly width: number
  readonly height: number
}

export const imageTypes: ReadonlyArray<ImageType> = ["image/png", "image/jpeg", "image/gif", "image/webp", "image/svg+xml"]

export const isImageType = (value: unknown): value is ImageType => imageTypes.some((type) => type === value)

const ascii = (bytes: Uint8Array, at: number, text: string): boolean => {
  if (at + text.length > bytes.length) return false
  for (let i = 0; i < text.length; i++) if (bytes[at + i] !== text.charCodeAt(i)) return false
  return true
}

const u16be = (bytes: Uint8Array, at: number): number => (bytes[at]! << 8) | bytes[at + 1]!

const u16le = (bytes: Uint8Array, at: number): number => bytes[at]! | (bytes[at + 1]! << 8)

const u24le = (bytes: Uint8Array, at: number): number => bytes[at]! | (bytes[at + 1]! << 8) | (bytes[at + 2]! << 16)

const u32be = (bytes: Uint8Array, at: number): number => ((bytes[at]! << 24) >>> 0) + (bytes[at + 1]! << 16) + (bytes[at + 2]! << 8) + bytes[at + 3]!

const sized = (type: ImageType, width: number, height: number): ImageHeader | null =>
  width > 0 && height > 0 ? { type, width, height } : null

const png = (bytes: Uint8Array): ImageHeader | null =>
  bytes.length >= 24 && ascii(bytes, 12, "IHDR") ? sized("image/png", u32be(bytes, 16), u32be(bytes, 20)) : null

const gif = (bytes: Uint8Array): ImageHeader | null =>
  bytes.length >= 10 ? sized("image/gif", u16le(bytes, 6), u16le(bytes, 8)) : null

const isFrameMarker = (marker: number): boolean =>
  marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc

const jpeg = (bytes: Uint8Array): ImageHeader | null => {
  let at = 2
  while (at + 4 <= bytes.length) {
    if (bytes[at] !== 0xff) return null
    const marker = bytes[at + 1]!
    if (marker === 0xff) {
      at++
      continue
    }
    if (marker === 0xd8 || (marker >= 0xd0 && marker <= 0xd7) || marker === 0x01) {
      at += 2
      continue
    }
    if (marker === 0xd9 || marker === 0xda) return null
    const length = u16be(bytes, at + 2)
    if (length < 2) return null
    if (isFrameMarker(marker)) return at + 9 <= bytes.length ? sized("image/jpeg", u16be(bytes, at + 7), u16be(bytes, at + 5)) : null
    at += 2 + length
  }
  return null
}

const webp = (bytes: Uint8Array): ImageHeader | null => {
  if (bytes.length < 30) return null
  if (ascii(bytes, 12, "VP8 ")) {
    if (bytes[23] !== 0x9d || bytes[24] !== 0x01 || bytes[25] !== 0x2a) return null
    return sized("image/webp", u16le(bytes, 26) & 0x3fff, u16le(bytes, 28) & 0x3fff)
  }
  if (ascii(bytes, 12, "VP8L")) {
    if (bytes[20] !== 0x2f) return null
    const bits = bytes[21]! | (bytes[22]! << 8) | (bytes[23]! << 16) | (bytes[24]! << 24)
    return sized("image/webp", (bits & 0x3fff) + 1, ((bits >>> 14) & 0x3fff) + 1)
  }
  if (ascii(bytes, 12, "VP8X")) return sized("image/webp", u24le(bytes, 24) + 1, u24le(bytes, 27) + 1)
  return null
}

const svgLength = (tag: string, name: string): number | null => {
  const match = new RegExp(`\\s${name}\\s*=\\s*["']\\s*([0-9]*\\.?[0-9]+(?:[eE][-+]?[0-9]+)?)\\s*(px)?\\s*["']`).exec(tag)
  return match === null ? null : Number(match[1])
}

const svg = (bytes: Uint8Array): ImageHeader | null => {
  const head = new TextDecoder("utf-8", { fatal: false }).decode(bytes.subarray(0, 4096))
  const start = /<svg[\s>]/.exec(head)
  if (start === null || !/^(?:﻿)?\s*(?:<\?xml[^>]*\?>\s*|<!--[\s\S]*?-->\s*|<!DOCTYPE[^>]*>\s*)*$/.test(head.slice(0, start.index))) return null
  const end = head.indexOf(">", start.index)
  if (end < 0) return null
  const tag = head.slice(start.index, end)
  const width = svgLength(tag, "width")
  const height = svgLength(tag, "height")
  if (width !== null && height !== null) return sized("image/svg+xml", width, height)
  const box = /\sviewBox\s*=\s*["']\s*([^"']*)["']/.exec(tag)
  const parts = box === null ? [] : box[1]!.trim().split(/[\s,]+/).map(Number)
  if (parts.length === 4 && parts.every(Number.isFinite)) return sized("image/svg+xml", parts[2]!, parts[3]!)
  return { type: "image/svg+xml", width: 300, height: 150 }
}

export const readImageHeader = (bytes: Uint8Array): ImageHeader | null => {
  if (ascii(bytes, 0, "\x89PNG\r\n\x1a\n")) return png(bytes)
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return jpeg(bytes)
  if (ascii(bytes, 0, "GIF87a") || ascii(bytes, 0, "GIF89a")) return gif(bytes)
  if (ascii(bytes, 0, "RIFF") && ascii(bytes, 8, "WEBP")) return webp(bytes)
  return svg(bytes)
}

export const imagePixelLimit = 268_435_456
