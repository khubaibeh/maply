import { Data, Effect } from "effect"

export interface XmlElement {
  readonly name: string
  readonly attributes: ReadonlyMap<string, string>
  readonly children: ReadonlyArray<XmlElement | string>
}

export class XmlError extends Data.TaggedError("XmlError")<{
  readonly reason: "syntax" | "too-many"
  readonly detail: string
}> {}

interface Building {
  readonly name: string
  readonly attributes: Map<string, string>
  readonly children: Array<XmlElement | string>
}

const prolog = /^(?:﻿)?(?:<\?xml(?:\s+[A-Za-z]+\s*=\s*(?:"[^"<>]*"|'[^'<>]*'))*\s*\?>)?(?:\s|<!--(?:[^-]|-(?!-))*-->)*/y

const tagOpen = /<([A-Za-z_][-A-Za-z0-9_.:]*)/y

const attributePattern = /\s+([A-Za-z_][-A-Za-z0-9_.:]*)\s*=\s*(?:"([^"<]*)"|'([^'<]*)')/y

const tagEnd = /\s*(\/?)>/y

const closeTag = /<\/([A-Za-z_][-A-Za-z0-9_.:]*)\s*>/y

const comment = /<!--(?:[^-]|-(?!-))*-->/y

const textRun = /[^<]+/y

const tail = /(?:\s|<!--(?:[^-]|-(?!-))*-->)*$/y

const named: Readonly<Record<string, string>> = { amp: "&", lt: "<", gt: ">", quot: "\"", apos: "'" }

const allowedCode = (code: number): boolean =>
  code === 0x9 || code === 0xa || code === 0xd || (code >= 0x20 && code <= 0xd7ff) || (code >= 0xe000 && code <= 0xfffd) || (code >= 0x10000 && code <= 0x10ffff)

const decode = (raw: string): string | null => {
  let bad = false
  const out = raw.replace(/&([^;&]*);|&/g, (_, body: string | undefined) => {
    if (body === undefined) {
      bad = true
      return ""
    }
    if (body in named) return named[body]!
    const code = /^#[0-9]+$/.test(body) ? Number(body.slice(1)) : /^#x[0-9a-fA-F]+$/.test(body) ? parseInt(body.slice(2), 16) : -1
    if (!allowedCode(code)) {
      bad = true
      return ""
    }
    return String.fromCodePoint(code)
  })
  return bad ? null : out
}

const normalizeAttribute = (raw: string): string => raw.replace(/\r\n|[\t\n\r]/g, " ")

const at = (pattern: RegExp, text: string, index: number): RegExpExecArray | null => {
  pattern.lastIndex = index
  return pattern.exec(text)
}

export const parseXml = (text: string, nodeLimit: number): Effect.Effect<XmlElement, XmlError> =>
  Effect.suspend(() => {
    const syntax = (detail: string) => Effect.fail(new XmlError({ reason: "syntax", detail }))
    if (/[^\t\n\r -�]/.test(text)) return syntax("forbidden character")
    let index = at(prolog, text, 0)![0].length
    const stack: Array<Building> = []
    let root: XmlElement | null = null
    let nodes = 0
    while (index < text.length) {
      if (stack.length === 0 && root !== null) break
      const parent = stack[stack.length - 1]
      if (text.startsWith("<!--", index)) {
        const found = at(comment, text, index)
        if (found === null) return syntax(`bad comment at ${index}`)
        index += found[0].length
        continue
      }
      if (text.startsWith("</", index)) {
        const found = at(closeTag, text, index)
        if (found === null || parent === undefined || found[1] !== parent.name) return syntax(`bad close tag at ${index}`)
        stack.pop()
        const done: XmlElement = parent
        if (stack.length === 0) root = done
        else stack[stack.length - 1]!.children.push(done)
        index += found[0].length
        continue
      }
      if (text[index] === "<") {
        const open = at(tagOpen, text, index)
        if (open === null) return syntax(`bad tag at ${index}`)
        if (++nodes > nodeLimit) return Effect.fail(new XmlError({ reason: "too-many", detail: `over ${nodeLimit} elements` }))
        index += open[0].length
        const attributes = new Map<string, string>()
        for (;;) {
          const found = at(attributePattern, text, index)
          if (found === null) break
          const value = decode(normalizeAttribute(found[2] ?? found[3]!))
          if (value === null || attributes.has(found[1]!)) return syntax(`bad attribute ${found[1]} at ${index}`)
          attributes.set(found[1]!, value)
          index += found[0].length
        }
        const end = at(tagEnd, text, index)
        if (end === null) return syntax(`bad tag end at ${index}`)
        index += end[0].length
        const element: Building = { name: open[1]!, attributes, children: [] }
        if (end[1] === "/") {
          if (parent === undefined) root = element
          else parent.children.push(element)
        } else stack.push(element)
        continue
      }
      const found = at(textRun, text, index)!
      if (parent === undefined) return syntax(`text outside the root at ${index}`)
      const value = decode(found[0].replace(/\r\n?/g, "\n"))
      if (value === null) return syntax(`bad text at ${index}`)
      parent.children.push(value)
      index += found[0].length
    }
    if (root === null || stack.length > 0) return syntax("unclosed root")
    if (at(tail, text, index)![0].length !== text.length - index) return syntax("content after the root")
    return Effect.succeed(root)
  })
