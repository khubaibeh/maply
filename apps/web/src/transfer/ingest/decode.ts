export type TextEncoding = "utf-8" | "utf-16le" | "utf-16be" | "windows-1252"

export interface DecodedText {
  readonly text: string
  readonly encoding: TextEncoding
  readonly fallback: boolean
}

const bomOf = (bytes: Uint8Array): { readonly encoding: TextEncoding; readonly skip: number } | null => {
  if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) return { encoding: "utf-8", skip: 3 }
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return { encoding: "utf-16le", skip: 2 }
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return { encoding: "utf-16be", skip: 2 }
  return null
}

export const decodeText = (bytes: Uint8Array): DecodedText => {
  const bom = bomOf(bytes)
  if (bom !== null) {
    return { text: new TextDecoder(bom.encoding, { ignoreBOM: true }).decode(bytes.subarray(bom.skip)), encoding: bom.encoding, fallback: false }
  }
  try {
    return { text: new TextDecoder("utf-8", { fatal: true }).decode(bytes), encoding: "utf-8", fallback: false }
  } catch {
    return { text: new TextDecoder("windows-1252").decode(bytes), encoding: "windows-1252", fallback: true }
  }
}
