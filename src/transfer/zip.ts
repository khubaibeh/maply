import { Data, Effect } from "effect"

export type Bytes = Uint8Array<ArrayBuffer>

export class ZipError extends Data.TaggedError("ZipError")<{
  readonly reason: "not-zip" | "zip64" | "encrypted" | "method" | "too-big" | "too-many" | "duplicate" | "crc" | "truncated"
  readonly detail: string
}> {}

const crcTable = (() => {
  const table = new Uint32Array(256)
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    table[n] = c >>> 0
  }
  return table
})()

export class Crc32 {
  private value = 0xffffffff

  update(bytes: Bytes): void {
    let c = this.value
    for (let i = 0; i < bytes.length; i++) c = crcTable[(c ^ bytes[i]!) & 0xff]! ^ (c >>> 8)
    this.value = c
  }

  digest(): number {
    return (this.value ^ 0xffffffff) >>> 0
  }
}

export const crc32 = (bytes: Bytes): number => {
  const crc = new Crc32()
  crc.update(bytes)
  return crc.digest()
}

const encoder = new TextEncoder()

const u32Max = 0xffffffff

const deflate = (blob: Blob): Effect.Effect<Blob, ZipError> =>
  Effect.tryPromise({
    try: () => new Response(blob.stream().pipeThrough(new CompressionStream("deflate-raw"))).blob(),
    catch: (error) => new ZipError({ reason: "truncated", detail: String(error) })
  })

export interface ZipInput {
  readonly name: string
  readonly parts: Array<Bytes>
  readonly method: "store" | "deflate"
}

interface Written {
  readonly name: Bytes
  readonly method: number
  readonly crc: number
  readonly size: number
  readonly data: Blob
  readonly packed: number
  readonly offset: number
}

const header = (size: number): { readonly bytes: Bytes; readonly view: DataView } => {
  const bytes = new Uint8Array(size)
  return { bytes, view: new DataView(bytes.buffer) }
}

const localHeader = (entry: Omit<Written, "offset">): Bytes => {
  const { bytes, view } = header(30 + entry.name.length)
  view.setUint32(0, 0x04034b50, true)
  view.setUint16(4, 20, true)
  view.setUint16(6, 0x0800, true)
  view.setUint16(8, entry.method, true)
  view.setUint16(12, 0x21, true)
  view.setUint32(14, entry.crc, true)
  view.setUint32(18, entry.packed, true)
  view.setUint32(22, entry.size, true)
  view.setUint16(26, entry.name.length, true)
  bytes.set(entry.name, 30)
  return bytes
}

const centralHeader = (entry: Written): Bytes => {
  const { bytes, view } = header(46 + entry.name.length)
  view.setUint32(0, 0x02014b50, true)
  view.setUint16(4, 20, true)
  view.setUint16(6, 20, true)
  view.setUint16(8, 0x0800, true)
  view.setUint16(10, entry.method, true)
  view.setUint16(14, 0x21, true)
  view.setUint32(16, entry.crc, true)
  view.setUint32(20, entry.packed, true)
  view.setUint32(24, entry.size, true)
  view.setUint16(28, entry.name.length, true)
  view.setUint32(42, entry.offset, true)
  bytes.set(entry.name, 46)
  return bytes
}

const endRecord = (count: number, size: number, offset: number): Bytes => {
  const { bytes, view } = header(22)
  view.setUint32(0, 0x06054b50, true)
  view.setUint16(8, count, true)
  view.setUint16(10, count, true)
  view.setUint32(12, size, true)
  view.setUint32(16, offset, true)
  return bytes
}

export const writeZip = (entries: ReadonlyArray<ZipInput>): Effect.Effect<Blob, ZipError> =>
  Effect.gen(function*() {
    if (entries.length > 0xffff) return yield* new ZipError({ reason: "too-many", detail: `${entries.length} entries` })
    const parts: Array<BlobPart> = []
    const written: Array<Written> = []
    let offset = 0
    for (const input of entries) {
      const crc = new Crc32()
      let size = 0
      for (const part of input.parts) {
        crc.update(part)
        size += part.length
      }
      const raw = new Blob(input.parts)
      const data = input.method === "deflate" ? yield* deflate(raw) : raw
      if (size > u32Max || data.size > u32Max || offset > u32Max) {
        return yield* new ZipError({ reason: "too-big", detail: `${input.name} needs zip64` })
      }
      const entry = { name: encoder.encode(input.name), method: input.method === "deflate" ? 8 : 0, crc: crc.digest(), size, data, packed: data.size }
      const local = localHeader(entry)
      parts.push(local, data)
      written.push({ ...entry, offset })
      offset += local.length + data.size
    }
    const start = offset
    for (const entry of written) {
      const central = centralHeader(entry)
      parts.push(central)
      offset += central.length
    }
    if (offset > u32Max) return yield* new ZipError({ reason: "too-big", detail: "archive needs zip64" })
    parts.push(endRecord(written.length, offset - start, start))
    return new Blob(parts, { type: "application/zip" })
  })

export interface ZipLimits {
  readonly fileBytes: number
  readonly entries: number
  readonly entryBytes: number
  readonly totalBytes: number
}

export interface ZipEntry {
  readonly name: string
  readonly method: number
  readonly crc: number
  readonly packed: number
  readonly size: number
  readonly offset: number
}

export interface ZipArchive {
  readonly bytes: Bytes
  readonly entries: ReadonlyMap<string, ZipEntry>
  readonly limits: ZipLimits
}

const fail = (reason: ZipError["reason"], detail: string) => Effect.fail(new ZipError({ reason, detail }))

const findEnd = (bytes: Bytes, view: DataView): number => {
  const stop = Math.max(0, bytes.length - 22 - 0xffff)
  for (let at = bytes.length - 22; at >= stop; at--) {
    if (view.getUint32(at, true) === 0x06054b50 && at + 22 + view.getUint16(at + 20, true) === bytes.length) return at
  }
  return -1
}

const ignored = (name: string): boolean => name.endsWith("/") || name.startsWith("__MACOSX/")

export const openZip = (bytes: Bytes, limits: ZipLimits): Effect.Effect<ZipArchive, ZipError> =>
  Effect.gen(function*() {
    if (bytes.length > limits.fileBytes) return yield* fail("too-big", `file is ${bytes.length} bytes`)
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
    if (bytes.length < 22) return yield* fail("not-zip", "file too short")
    const end = findEnd(bytes, view)
    if (end < 0) return yield* fail("not-zip", "no end record")
    if (end >= 20 && view.getUint32(end - 20, true) === 0x07064b50) return yield* fail("zip64", "zip64 locator")
    const count = view.getUint16(end + 10, true)
    const size = view.getUint32(end + 12, true)
    const start = view.getUint32(end + 16, true)
    if (view.getUint16(end + 4, true) !== 0 || view.getUint16(end + 6, true) !== 0 || view.getUint16(end + 8, true) !== count) {
      return yield* fail("not-zip", "split archive")
    }
    if (count === 0xffff || size === u32Max || start === u32Max) return yield* fail("zip64", "zip64 end record")
    if (count > limits.entries) return yield* fail("too-many", `${count} entries`)
    if (start + size > end) return yield* fail("truncated", "central directory out of range")
    const entries = new Map<string, ZipEntry>()
    let total = 0
    let at = start
    const names = new TextDecoder("utf-8", { fatal: false })
    for (let i = 0; i < count; i++) {
      if (at + 46 > end || view.getUint32(at, true) !== 0x02014b50) return yield* fail("truncated", "bad central header")
      const flags = view.getUint16(at + 8, true)
      const method = view.getUint16(at + 10, true)
      const crc = view.getUint32(at + 16, true)
      const packed = view.getUint32(at + 20, true)
      const unpacked = view.getUint32(at + 24, true)
      const nameLength = view.getUint16(at + 28, true)
      const extraLength = view.getUint16(at + 30, true)
      const commentLength = view.getUint16(at + 32, true)
      const offset = view.getUint32(at + 42, true)
      if (at + 46 + nameLength > end) return yield* fail("truncated", "bad central name")
      const name = names.decode(bytes.subarray(at + 46, at + 46 + nameLength))
      at += 46 + nameLength + extraLength + commentLength
      if (packed === u32Max || unpacked === u32Max || offset === u32Max) return yield* fail("zip64", name)
      if (entries.has(name)) return yield* fail("duplicate", name)
      if (ignored(name)) continue
      if ((flags & 1) !== 0) return yield* fail("encrypted", name)
      if (method !== 0 && method !== 8) return yield* fail("method", `${name} uses method ${method}`)
      if (unpacked > limits.entryBytes) return yield* fail("too-big", `${name} is ${unpacked} bytes`)
      total += unpacked
      if (total > limits.totalBytes) return yield* fail("too-big", "archive unpacks too big")
      if (offset + 30 > start || view.getUint32(offset, true) !== 0x04034b50) return yield* fail("truncated", `${name} has no local header`)
      const dataAt = offset + 30 + view.getUint16(offset + 26, true) + view.getUint16(offset + 28, true)
      if (dataAt + packed > start) return yield* fail("truncated", `${name} runs past its end`)
      if (method === 0 && packed !== unpacked) return yield* fail("truncated", `${name} size mismatch`)
      entries.set(name, { name, method, crc, packed, size: unpacked, offset: dataAt })
    }
    return { bytes, entries, limits }
  })

const inflate = (data: Bytes, cap: number): Effect.Effect<Bytes, ZipError> =>
  Effect.tryPromise({
    try: async () => {
      const reader = new Blob([data]).stream().pipeThrough(new DecompressionStream("deflate-raw")).getReader()
      const chunks: Array<Bytes> = []
      let size = 0
      for (;;) {
        const next = await reader.read()
        if (next.done) break
        size += next.value.length
        if (size > cap) {
          await reader.cancel()
          return null
        }
        chunks.push(next.value)
      }
      const out = new Uint8Array(size)
      let at = 0
      for (const chunk of chunks) {
        out.set(chunk, at)
        at += chunk.length
      }
      return out
    },
    catch: (error) => new ZipError({ reason: "truncated", detail: String(error) })
  }).pipe(Effect.flatMap((out) => out === null ? fail("too-big", "entry unpacks past its size") : Effect.succeed(out)))

export const readEntry = (archive: ZipArchive, entry: ZipEntry): Effect.Effect<Bytes, ZipError> =>
  Effect.gen(function*() {
    const data = archive.bytes.subarray(entry.offset, entry.offset + entry.packed)
    const out = entry.method === 0 ? data : yield* inflate(data, entry.size)
    if (out.length !== entry.size) return yield* fail("truncated", `${entry.name} size mismatch`)
    if (crc32(out) !== entry.crc) return yield* fail("crc", entry.name)
    return out
  })
