import { describe, expect, it } from "vitest"
import { readTable } from "./delimited.ts"
import { gridLimits } from "./grid.ts"
import { guessHeader, guessKeyColumn, importStats, incomingGrid, mergeGrid } from "./gridImport.ts"

const timed = (label: string, run: () => void): number => {
  const start = performance.now()
  run()
  const spent = performance.now() - start
  console.log(`${label}: ${spent.toFixed(1)} ms`)
  return spent
}

describe("import at scale", () => {
  it("reads, plans and merges 100k rows of 5 columns", () => {
    const lines = ["floor;code;label;area;note"]
    for (let i = 0; i < 100_000; i++) lines.push(`${i % 9};rect_${i};"Room ${i}";${i % 50},5;x`)
    const text = lines.join("\r\n")
    const names = new Set(Array.from({ length: 50_000 }, (_, i) => `rect_${i * 2}`))
    const isName = (key: string) => names.has(key)
    let rows: Array<Array<string>> = []
    const read = timed("read 100k rows", () => {
      rows = readTable(text, ";", { rows: gridLimits.cells + 1, columns: gridLimits.columns }).rows
    })
    let keyCol = -1
    const guess = timed("guess header and key", () => {
      keyCol = guessKeyColumn(rows, guessHeader(rows), isName)
    })
    expect(keyCol).toBe(1)
    const incoming = incomingGrid(rows, true, keyCol)
    const current = { headers: ["name", "Floor"], rows: Array.from({ length: 50_000 }, (_, i) => [`rect_${i * 3}`, "0"]) }
    let added = 0
    const plan = timed("stats and merge", () => {
      importStats(incoming, isName)
      added = mergeGrid(current, incoming).added
    })
    expect(added).toBe(100_000 - Math.ceil(100_000 / 3))
    expect(read).toBeLessThan(800)
    expect(guess).toBeLessThan(400)
    expect(plan).toBeLessThan(600)
  })
})
