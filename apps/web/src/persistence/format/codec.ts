import type { Element, Id } from "../../domain/model.ts"
import { normalizeAngle } from "../../domain/rotation.ts"
import { aliasBit, PathChunk, PathData, pathFault, pointCount, reservedMeta, seenStamp } from "../../domain/path/path.ts"

export const pageLimits = {
  pageElements: 64,
  pageBytes: 65_536,
  chunkBytes: 16_384,
  inlineText: 1024,
  compactBelow: 0.5,
  compactPages: 2
} as const

export interface PayloadRef {
  readonly element: Id
  readonly chunk: number
  readonly version: number
}

export interface PayloadEntry extends PayloadRef {
  readonly offset: number
  readonly length: number
}

export type Payload = PathChunk | string

export interface Corrupt {
  readonly kind: "corrupt"
  readonly page: number
  readonly reason: "framing" | "offsets" | "tag" | "number" | "string" | "ref" | "version" | "flags" | "meta" | "alias" | "grammar"
}

export interface DecodedPage {
  readonly kind: "page"
  readonly elements: ReadonlyArray<Element>
  readonly refs: ReadonlyArray<PayloadRef>
}

export interface ChunkLookup {
  payload(ref: PayloadRef): Payload | null
}

export interface TextVersions {
  versionOf(element: Id, text: string): number
}

export const payloadKey = (element: Id, chunk: number, version: number): string => `${element}\u0000${chunk}\u0000${version}`

export const refKey = (ref: PayloadRef): string => payloadKey(ref.element, ref.chunk, ref.version)

const pageMagic = 0x5050414d
const format = 1
const typeCodes = { rect: 0, circle: 1, path: 2, text: 3, image: 4 } as const
const noString = 0xffff

class Bytes {
  buffer: ArrayBuffer
  view: DataView
  at = 0

  constructor(size: number) {
    this.buffer = new ArrayBuffer(size)
    this.view = new DataView(this.buffer)
  }

  ensure(extra: number): void {
    if (this.at + extra <= this.buffer.byteLength) return
    const next = new ArrayBuffer(Math.max(this.buffer.byteLength * 2, this.at + extra))
    new Uint8Array(next).set(new Uint8Array(this.buffer))
    this.buffer = next
    this.view = new DataView(next)
  }

  u8(value: number): void {
    this.ensure(1)
    this.view.setUint8(this.at, value)
    this.at += 1
  }

  u16(value: number): void {
    this.ensure(2)
    this.view.setUint16(this.at, value, true)
    this.at += 2
  }

  u32(value: number): void {
    this.ensure(4)
    this.view.setUint32(this.at, value, true)
    this.at += 4
  }

  f64(value: number): void {
    this.ensure(8)
    this.view.setFloat64(this.at, value, true)
    this.at += 8
  }

  str(value: string): void {
    this.u32(value.length)
    this.ensure(value.length * 2)
    for (let i = 0; i < value.length; i++) this.view.setUint16(this.at + i * 2, value.charCodeAt(i), true)
    this.at += value.length * 2
  }

  align(n: number): void {
    while (this.at % n !== 0) this.u8(0)
  }

  done(): ArrayBuffer {
    return this.buffer.slice(0, this.at)
  }
}

const littleEndian = new Uint8Array(new Uint16Array([1]).buffer)[0] === 1
const shortUnits = Array.from({ length: 25 }, (_, n) => new Array<number>(n).fill(0))

class Reader {
  readonly buffer: ArrayBuffer
  readonly view: DataView
  at = 0
  failed: Corrupt["reason"] | null = null

  constructor(buffer: ArrayBuffer) {
    this.buffer = buffer
    this.view = new DataView(buffer)
  }

  fail(reason: Corrupt["reason"]): number {
    if (this.failed === null) this.failed = reason
    this.at = this.buffer.byteLength
    return 0
  }

  room(n: number): boolean {
    if (this.at + n <= this.buffer.byteLength) return true
    this.fail("framing")
    return false
  }

  u8(): number {
    if (!this.room(1)) return 0
    return this.view.getUint8(this.at++)
  }

  u16(): number {
    if (!this.room(2)) return 0
    const v = this.view.getUint16(this.at, true)
    this.at += 2
    return v
  }

  u32(): number {
    if (!this.room(4)) return 0
    const v = this.view.getUint32(this.at, true)
    this.at += 4
    return v
  }

  f64(): number {
    if (!this.room(8)) return 0
    const v = this.view.getFloat64(this.at, true)
    this.at += 8
    if (!Number.isFinite(v)) return this.fail("number")
    return v
  }

  str(): string {
    const n = this.u32()
    if (this.at + n * 2 > this.buffer.byteLength) {
      this.fail("string")
      return ""
    }
    const at = this.at
    this.at += n * 2
    if (n <= 24) {
      const view = this.view
      switch (n) {
        case 0:
          return ""
        case 1:
          return String.fromCharCode(view.getUint16(at, true))
        case 2:
          return String.fromCharCode(view.getUint16(at, true), view.getUint16(at + 2, true))
        case 3:
          return String.fromCharCode(view.getUint16(at, true), view.getUint16(at + 2, true), view.getUint16(at + 4, true))
      }
      const units = shortUnits[n]!
      for (let i = 0; i < n; i++) units[i] = view.getUint16(at + i * 2, true)
      return String.fromCharCode.apply(null, units)
    }
    let units: Uint16Array
    if (littleEndian && (at & 1) === 0) units = new Uint16Array(this.buffer, at, n)
    else {
      units = new Uint16Array(n)
      for (let i = 0; i < n; i++) units[i] = this.view.getUint16(at + i * 2, true)
    }
    let out = ""
    for (let i = 0; i < n; i += 4096) out += String.fromCharCode.apply(null, units.subarray(i, Math.min(n, i + 4096)) as unknown as Array<number>)
    return out
  }
}

export const turnFlag = 16

export const elementBound = (element: Element): number => {
  let n = 48 + (element.id.length + element.name.length + element.orderKey.length) * 2
  if (element.type !== "circle" && element.type !== "path" && element.rotation !== undefined) n += 9
  switch (element.type) {
    case "rect":
    case "circle":
      return n + 64 + (element.fill.length + element.stroke.length) * 2
    case "path":
      return n + 64 + (element.fill.length + element.stroke.length) * 2 + element.path.chunks.length * 20
    case "text":
      n += 64 + element.fill.length * 2
      return n + (element.text.length * 2 <= pageLimits.inlineText ? element.text.length * 2 : 16)
    case "image":
      return n + 96 + (element.assetId?.length ?? 0) * 2
  }
}

const strings = (members: ReadonlyArray<Element>): Map<string, number> => {
  const table = new Map<string, number>()
  const add = (value: string) => {
    if (!table.has(value) && table.size < noString) table.set(value, table.size)
  }
  for (const element of members) {
    if (element.type === "image") {
      if (element.assetId !== null) add(element.assetId)
    } else {
      add(element.fill)
      if (element.type !== "text") add(element.stroke)
    }
  }
  return table
}

export const textPayload = (text: string): boolean => text.length * 2 > pageLimits.inlineText

export const encodePage = (members: ReadonlyArray<Element>, texts: TextVersions, at?: Float64Array): ArrayBuffer => {
  const table = strings(members)
  let bound = 64 + members.length * 4
  for (const element of members) bound += elementBound(element)
  const out = new Bytes(bound)
  out.u32(pageMagic)
  out.u8(format)
  out.u8(0)
  out.u16(members.length)
  out.u16(table.size)
  for (const value of table.keys()) out.str(value)
  const offsets = out.at
  out.ensure(members.length * 4)
  out.at += members.length * 4
  const ref = (value: string) => {
    const at = table.get(value)
    if (at !== undefined) out.u16(at)
    else {
      out.u16(noString)
      out.str(value)
    }
  }
  members.forEach((element, i) => {
    out.view.setUint32(offsets + i * 4, out.at, true)
    out.u8(typeCodes[element.type])
    const angle = element.type === "circle" || element.type === "path" ? undefined : element.rotation
    out.u8(
      (element.locked ? 1 : 0) | (element.visible ? 2 : 0) | (element.bindable ? 4 : 0) |
        (element.type === "path" && element.closed ? 8 : 0) | (angle === undefined ? 0 : turnFlag)
    )
    out.str(element.id)
    out.str(element.name)
    out.str(element.orderKey)
    switch (element.type) {
      case "rect":
        out.f64(at === undefined ? element.x : at[i * 2]!)
        out.f64(at === undefined ? element.y : at[i * 2 + 1]!)
        out.f64(element.width)
        out.f64(element.height)
        ref(element.fill)
        ref(element.stroke)
        out.f64(element.strokeWidth)
        if (angle !== undefined) out.f64(angle)
        return
      case "circle":
        out.f64(at === undefined ? element.cx : at[i * 2]!)
        out.f64(at === undefined ? element.cy : at[i * 2 + 1]!)
        out.f64(element.r)
        ref(element.fill)
        ref(element.stroke)
        out.f64(element.strokeWidth)
        return
      case "path":
        out.f64(at === undefined ? element.x : at[i * 2]!)
        out.f64(at === undefined ? element.y : at[i * 2 + 1]!)
        ref(element.fill)
        ref(element.stroke)
        out.f64(element.strokeWidth)
        out.u32(element.path.chunks.length)
        for (const chunk of element.path.chunks) {
          out.f64(chunk.id)
          out.f64(chunk.version)
          out.u32(chunk.count)
        }
        return
      case "text":
        out.f64(at === undefined ? element.x : at[i * 2]!)
        out.f64(at === undefined ? element.y : at[i * 2 + 1]!)
        out.f64(element.width)
        out.f64(element.height)
        out.f64(element.fontSize)
        ref(element.fill)
        if (textPayload(element.text)) {
          out.u8(1)
          out.f64(texts.versionOf(element.id, element.text))
          out.u32(element.text.length)
        } else {
          out.u8(0)
          out.str(element.text)
        }
        if (angle !== undefined) out.f64(angle)
        return
      case "image":
        out.f64(at === undefined ? element.x : at[i * 2]!)
        out.f64(at === undefined ? element.y : at[i * 2 + 1]!)
        out.f64(element.width)
        out.f64(element.height)
        out.u8(element.assetId === null ? 0 : 1)
        if (element.assetId !== null) ref(element.assetId)
        out.f64(element.crop.x)
        out.f64(element.crop.y)
        out.f64(element.crop.width)
        out.f64(element.crop.height)
        if (angle !== undefined) out.f64(angle)
        return
    }
  })
  return out.done()
}

export const decodePage = (page: number, data: ArrayBuffer, lookup: ChunkLookup): DecodedPage | Corrupt => {
  const r = new Reader(data)
  const corrupt = (reason: Corrupt["reason"]): Corrupt => ({ kind: "corrupt", page, reason })
  if (r.u32() !== pageMagic || r.u8() !== format) return corrupt("framing")
  r.u8()
  const count = r.u16()
  const tableSize = r.u16()
  if (count > pageLimits.pageElements) return corrupt("framing")
  const table: Array<string> = []
  for (let i = 0; i < tableSize; i++) table.push(r.str())
  const offsets: Array<number> = []
  for (let i = 0; i < count; i++) offsets.push(r.u32())
  if (r.failed !== null) return corrupt(r.failed)
  const elements: Array<Element> = []
  const refs: Array<PayloadRef> = []
  let last = r.at
  for (let i = 0; i < count; i++) {
    const offset = offsets[i]!
    if (offset < last || offset >= data.byteLength) return corrupt("offsets")
    r.at = offset
    const code = r.u8()
    const flags = r.u8()
    if ((flags & ~(15 | turnFlag)) !== 0) return corrupt("tag")
    if ((flags & turnFlag) !== 0 && code !== 0 && code !== 3 && code !== 4) return corrupt("tag")
    const id = r.str()
    const name = r.str()
    const orderKey = r.str()
    const deref = (): string => {
      const at = r.u16()
      if (at === noString) return r.str()
      const value = table[at]
      if (value === undefined) {
        r.fail("ref")
        return ""
      }
      return value
    }
    const base = { id, name, orderKey, locked: (flags & 1) !== 0, visible: (flags & 2) !== 0 }
    let element: Element
    switch (code) {
      case 0: {
        const x = r.f64()
        const y = r.f64()
        const width = r.f64()
        const height = r.f64()
        const fill = deref()
        const stroke = deref()
        element = {
          ...base,
          type: "rect",
          x,
          y,
          width,
          height,
          fill,
          stroke,
          strokeWidth: r.f64(),
          bindable: (flags & 4) !== 0
        }
        break
      }
      case 1: {
        const cx = r.f64()
        const cy = r.f64()
        const radius = r.f64()
        const fill = deref()
        const stroke = deref()
        element = {
          ...base,
          type: "circle",
          cx,
          cy,
          r: radius,
          fill,
          stroke,
          strokeWidth: r.f64(),
          bindable: (flags & 4) !== 0
        }
        break
      }
      case 2: {
        const x = r.f64()
        const y = r.f64()
        const fill = deref()
        const stroke = deref()
        const strokeWidth = r.f64()
        const chunkCount = r.u32()
        const chunks: Array<PathChunk> = []
        for (let c = 0; c < chunkCount && r.failed === null; c++) {
          const chunkId = r.f64()
          const version = r.f64()
          const segments = r.u32()
          if (version <= 0) return corrupt("version")
          const ref = { element: id, chunk: chunkId, version }
          refs.push(ref)
          const chunk = lookup.payload(ref)
          if (chunk === null || typeof chunk === "string" || chunk.count !== segments) return corrupt("ref")
          chunks.push(chunk)
        }
        if (r.failed !== null) return corrupt(r.failed)
        const path = new PathData(chunks)
        const fault = pathFault(path)
        if (fault !== null) return corrupt(fault)
        element = {
          ...base,
          type: "path",
          x,
          y,
          path,
          closed: (flags & 8) !== 0,
          fill,
          stroke,
          strokeWidth,
          bindable: (flags & 4) !== 0
        }
        break
      }
      case 3: {
        const x = r.f64()
        const y = r.f64()
        const width = r.f64()
        const height = r.f64()
        const fontSize = r.f64()
        const fill = deref()
        const mode = r.u8()
        let text: string
        if (mode === 0) text = r.str()
        else if (mode === 1) {
          const version = r.f64()
          const length = r.u32()
          const ref = { element: id, chunk: 0, version }
          refs.push(ref)
          const payload = lookup.payload(ref)
          if (typeof payload !== "string" || payload.length !== length) return corrupt("ref")
          text = payload
        } else return corrupt("tag")
        element = { ...base, type: "text", x, y, width, height, text, fontSize, fill, bindable: false }
        break
      }
      case 4: {
        const x = r.f64()
        const y = r.f64()
        const width = r.f64()
        const height = r.f64()
        const hasAsset = r.u8()
        if (hasAsset > 1) return corrupt("tag")
        const assetId = hasAsset === 1 ? deref() : null
        const crop = { x: r.f64(), y: r.f64(), width: r.f64(), height: r.f64() }
        element = { ...base, type: "image", x, y, width, height, assetId, crop, bindable: false }
        break
      }
      default:
        return corrupt("tag")
    }
    if ((flags & turnFlag) !== 0 && element.type !== "circle" && element.type !== "path") {
      const angle = r.f64()
      if (r.failed !== null) return corrupt(r.failed)
      if (!Number.isFinite(angle)) return corrupt("number")
      const turned = normalizeAngle(angle)
      if (turned !== 0) element = { ...element, rotation: turned }
    }
    if (r.failed !== null) return corrupt(r.failed)
    elements.push(element)
    last = r.at
  }
  return { kind: "page", elements, refs }
}

export const metaFlag = 1

export const payloadBytes = (payload: Payload): number =>
  typeof payload === "string" ? payload.length * 2 : payload.byteLength + 4

export const encodePayload = (
  entries: ReadonlyArray<readonly [PayloadRef, Payload]>
): { readonly data: ArrayBuffer; readonly entries: ReadonlyArray<PayloadEntry> } => {
  let size = 0
  for (const [, payload] of entries) size += Math.ceil((payloadBytes(payload) + 8) / 8) * 8
  const out = new Bytes(size + 64)
  const written: Array<PayloadEntry> = []
  for (const [ref, payload] of entries) {
    out.align(8)
    const offset = out.at
    if (typeof payload === "string") {
      out.u32(0xffffffff)
      out.u32(payload.length)
      out.ensure(payload.length * 2)
      for (let i = 0; i < payload.length; i++) out.view.setUint16(out.at + i * 2, payload.charCodeAt(i), true)
      out.at += payload.length * 2
    } else {
      out.u32(payload.count)
      out.u32(payload.meta === null ? 0 : metaFlag)
      out.ensure(payload.byteLength)
      new Uint8Array(out.buffer, out.at, payload.coords.byteLength).set(
        new Uint8Array(payload.coords.buffer, payload.coords.byteOffset, payload.coords.byteLength)
      )
      out.at += payload.coords.byteLength
      new Uint8Array(out.buffer, out.at, payload.count).set(payload.tags)
      out.at += payload.count
      if (payload.meta !== null) {
        new Uint8Array(out.buffer, out.at, payload.count).set(payload.meta)
        out.at += payload.count
      }
    }
    written.push({ element: ref.element, chunk: ref.chunk, version: ref.version, offset, length: out.at - offset })
  }
  return { data: out.done(), entries: written }
}

export const decodePayload = (
  page: number,
  data: ArrayBuffer,
  entries: ReadonlyArray<PayloadEntry>,
  into: Map<string, Payload>
): Corrupt | null => {
  const view = new DataView(data)
  for (const entry of entries) {
    if (entry.offset % 8 !== 0 || entry.offset + entry.length > data.byteLength || entry.length < 8) {
      return { kind: "corrupt", page, reason: "offsets" }
    }
    if (!(entry.version > 0)) return { kind: "corrupt", page, reason: "version" }
    const head = view.getUint32(entry.offset, true)
    const length = view.getUint32(entry.offset + 4, true)
    if (head === 0xffffffff) {
      if (8 + length * 2 > entry.length) return { kind: "corrupt", page, reason: "string" }
      const units = new Uint16Array(data.slice(entry.offset + 8, entry.offset + 8 + length * 2))
      let text = ""
      for (let i = 0; i < length; i += 4096) text += String.fromCharCode(...units.subarray(i, Math.min(length, i + 4096)))
      into.set(refKey(entry), text)
      continue
    }
    const count = head
    const flags = length
    if ((flags & ~metaFlag) !== 0) return { kind: "corrupt", page, reason: "flags" }
    const hasMeta = flags === metaFlag
    const size = 8 + count * (hasMeta ? 50 : 49)
    if (hasMeta ? size !== entry.length : size > entry.length) return { kind: "corrupt", page, reason: "framing" }
    const start = entry.offset + 8
    const coords = new Float64Array(data.slice(start, start + count * 48))
    const tags = new Uint8Array(data.slice(start + count * 48, start + count * 49))
    const meta = hasMeta ? new Uint8Array(data.slice(start + count * 49, start + count * 50)) : null
    for (let i = 0; i < count; i++) {
      const tag = tags[i]!
      if (tag > 4) return { kind: "corrupt", page, reason: "tag" }
      const points = pointCount(tag)
      for (let p = 0; p < points * 2; p++) {
        if (!Number.isFinite(coords[i * 6 + p]!)) return { kind: "corrupt", page, reason: "number" }
      }
      if (meta === null) continue
      const value = meta[i]!
      if ((value & reservedMeta) !== 0 || (tag === 4 && value !== 0)) return { kind: "corrupt", page, reason: "meta" }
      if (tag === 0 && (value & aliasBit) !== 0) return { kind: "corrupt", page, reason: "alias" }
    }
    seenStamp(entry.version)
    seenStamp(entry.chunk)
    into.set(refKey(entry), new PathChunk(entry.chunk, entry.version, tags, coords, meta))
  }
  return null
}
