import type { Element, Id } from "../../domain/model.ts"
import { freshStamp } from "../../domain/path/path.ts"
import { pageLimits, type Payload, type PayloadEntry, type PayloadRef, payloadKey, refKey, textPayload } from "./codec.ts"

export interface PayloadPageInfo {
  readonly page: number
  readonly version: number
  readonly entries: ReadonlyArray<PayloadEntry>
  readonly bytes: number
  live: number
}

export interface StoredText {
  readonly text: string
  readonly version: number
}

export class Locator {
  readonly pageOf = new Map<Id, number>()
  readonly members = new Map<number, Set<Id>>()
  readonly payloadPageOf = new Map<string, number>()
  readonly payloadPages = new Map<number, PayloadPageInfo>()
  readonly entryBytes = new Map<string, number>()
  readonly refCount = new Map<string, number>()
  readonly refsOf = new Map<Id, ReadonlyArray<string>>()
  readonly texts = new Map<Id, StoredText>()
  openPage = 0
  nextPage = 1
  nextPayloadPage = 1

  newPage(): number {
    const page = this.nextPage++
    this.members.set(page, new Set())
    return page
  }

  place(id: Id): number {
    let page = this.openPage
    const open = page === 0 ? undefined : this.members.get(page)
    if (open === undefined || open.size >= pageLimits.pageElements) {
      page = this.newPage()
      this.openPage = page
    }
    this.members.get(page)!.add(id)
    this.pageOf.set(id, page)
    return page
  }

  move(id: Id, to: number): void {
    const from = this.pageOf.get(id)
    if (from !== undefined) this.members.get(from)?.delete(id)
    this.members.get(to)!.add(id)
    this.pageOf.set(id, to)
  }

  unplace(id: Id): number | undefined {
    const page = this.pageOf.get(id)
    if (page === undefined) return undefined
    this.pageOf.delete(id)
    this.members.get(page)?.delete(id)
    return page
  }

  dropPage(page: number): void {
    this.members.delete(page)
    if (this.openPage === page) this.openPage = 0
  }

  textVersion(id: Id, text: string): number {
    const stored = this.texts.get(id)
    if (stored !== undefined && stored.text === text) return stored.version
    const version = freshStamp()
    this.texts.set(id, { text, version })
    return version
  }

  addPayloadPage(info: PayloadPageInfo): void {
    this.payloadPages.set(info.page, info)
    for (const entry of info.entries) {
      const key = refKey(entry)
      this.payloadPageOf.set(key, info.page)
      this.entryBytes.set(key, entry.length)
      if ((this.refCount.get(key) ?? 0) > 0) info.live += entry.length
    }
  }

  dropPayloadPage(page: number): void {
    const info = this.payloadPages.get(page)
    if (info === undefined) return
    this.payloadPages.delete(page)
    for (const entry of info.entries) {
      const key = refKey(entry)
      if (this.payloadPageOf.get(key) === page) {
        this.payloadPageOf.delete(key)
        this.entryBytes.delete(key)
      }
    }
  }

  setRefs(id: Id, next: ReadonlyArray<string> | null): void {
    const before = this.refsOf.get(id)
    if (before !== undefined) for (const key of before) this.release(key)
    if (next === null || next.length === 0) this.refsOf.delete(id)
    else {
      for (const key of next) this.retain(key)
      this.refsOf.set(id, next)
    }
  }

  private retain(key: string): void {
    const count = this.refCount.get(key) ?? 0
    this.refCount.set(key, count + 1)
    if (count === 0) this.shift(key, 1)
  }

  private release(key: string): void {
    const count = this.refCount.get(key) ?? 0
    if (count <= 1) {
      this.refCount.delete(key)
      if (count === 1) this.shift(key, -1)
    } else this.refCount.set(key, count - 1)
  }

  private shift(key: string, sign: number): void {
    const page = this.payloadPageOf.get(key)
    if (page === undefined) return
    const info = this.payloadPages.get(page)
    if (info !== undefined) info.live += sign * (this.entryBytes.get(key) ?? 0)
  }
}

const noPayloads: ReadonlyArray<string> = Object.freeze([])

export const elementPayloads = (
  element: Element,
  versionOf: (id: Id, text: string) => number,
  out: Array<readonly [PayloadRef, Payload]> | null
): ReadonlyArray<string> => {
  if (element.type === "path") {
    const keys: Array<string> = []
    for (const chunk of element.path.chunks) {
      const key = payloadKey(element.id, chunk.id, chunk.version)
      keys.push(key)
      out?.push([{ element: element.id, chunk: chunk.id, version: chunk.version }, chunk])
    }
    return keys
  }
  if (element.type === "text" && textPayload(element.text)) {
    const version = versionOf(element.id, element.text)
    out?.push([{ element: element.id, chunk: 0, version }, element.text])
    return [payloadKey(element.id, 0, version)]
  }
  return noPayloads
}
