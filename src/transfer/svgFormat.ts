export const svgFormat = 1

export const svgNamespace = "http://www.w3.org/2000/svg"

export const fontFamily = "system-ui, sans-serif"

export const lineStep = 1.25

export const missingFill = "#d8dbe2"

export const missingStroke = "#9aa0ac"

export const imageId = (hash: string): string => `mappd-img-${hash}`

export const clipId = (index: number): string => `mappd-clip-${index}`

export const shapeId = (index: number): string => `mappd-shape-${index}`

export const isSafeId = (name: string): boolean => /^[A-Za-z_][A-Za-z0-9_-]*$/.test(name) && !name.startsWith("mappd-")

const forbidden = /[\u0000-\u0008\u000b\u000c\u000e-\u001f￾￿]|[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g

export const hasForbidden = (text: string): boolean => {
  forbidden.lastIndex = 0
  return forbidden.test(text)
}

export const escapeData = (text: string): string =>
  text.replace(/\\/g, "\\\\").replace(forbidden, (char) => `\\u${char.charCodeAt(0).toString(16).padStart(4, "0")}`)

export const unescapeData = (text: string): string | null => {
  if (/\\(?!\\|u[0-9a-f]{4})/.test(text.replace(/\\\\/g, ""))) return null
  return text.replace(/\\(\\|u([0-9a-f]{4}))/g, (_, all: string, hex: string | undefined) => hex === undefined ? all : String.fromCharCode(parseInt(hex, 16)))
}

export const dropForbidden = (text: string): string => text.replace(forbidden, "")

export const attribute = (text: string): string =>
  text.replace(/[&<>"\n\t\r]/g, (char) =>
    char === "&" ? "&amp;" : char === "<" ? "&lt;" : char === ">" ? "&gt;" : char === "\"" ? "&quot;" : `&#${char.charCodeAt(0)};`)

export const content = (text: string): string =>
  dropForbidden(text).replace(/[&<>\r]/g, (char) => char === "&" ? "&amp;" : char === "<" ? "&lt;" : char === ">" ? "&gt;" : "&#13;")

export const encodeMeta = (meta: ArrayLike<number>): string => Array.from(meta, (value) => value.toString(16)).join("")

export const decodeMeta = (text: string): Array<number> | null =>
  /^[0-7]*$/.test(text) ? Array.from(text, (char) => Number(char)) : null
