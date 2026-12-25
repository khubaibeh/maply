const digits = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz"
const base = digits.length

const digitAt = (key: string, index: number): number => {
  const char = key[index]
  return char === undefined ? 0 : digits.indexOf(char)
}

const midpoint = (a: string, b: string | null): string => {
  if (b !== null) {
    let n = 0
    while (n < b.length && (a[n] ?? "0") === b[n]) n++
    if (n > 0) return b.slice(0, n) + midpoint(a.slice(n), b.slice(n))
  }
  const da = digitAt(a, 0)
  const db = b === null ? base : digitAt(b, 0)
  if (db - da > 1) return digits[Math.round((da + db) / 2)]!
  if (b !== null && b.length > 1) return b.slice(0, 1)
  return digits[da]! + midpoint(a.slice(1), null)
}

export const keyBetween = (a: string | null, b: string | null): string => {
  if (a !== null && b !== null && a >= b) throw new Error(`keyBetween: ${a} >= ${b}`)
  return midpoint(a ?? "", b)
}

const suffixes = (prefix: string, count: number): Array<string> => {
  const radix = base - 2
  const width = Math.max(1, Math.ceil(Math.log(count + 1) / Math.log(radix)))
  const keys: Array<string> = new Array(count)
  for (let i = 0; i < count; i++) {
    let n = i
    let key = ""
    for (let w = 0; w < width; w++) {
      key = digits[1 + (n % radix)]! + key
      n = Math.floor(n / radix)
    }
    keys[i] = prefix + key
  }
  return keys
}

export const keysBetween = (a: string | null, b: string | null, count: number): Array<string> => {
  if (b === null) return suffixes(a ?? "a", count)
  const keys: Array<string> = new Array(count)
  const fill = (lo: string | null, hi: string | null, from: number, to: number) => {
    if (from >= to) return
    const mid = (from + to) >> 1
    const key = keyBetween(lo, hi)
    keys[mid] = key
    fill(lo, key, from, mid)
    fill(key, hi, mid + 1, to)
  }
  fill(a, b, 0, count)
  return keys
}

export const sequentialKeys = (count: number): Array<string> => suffixes("a", count)
