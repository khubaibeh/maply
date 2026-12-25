import { writeFileSync } from "node:fs"
import { fileURLToPath } from "node:url"

const view = new DataView(new ArrayBuffer(8))
const bits = (x) => {
  view.setFloat64(0, x)
  return view.getBigUint64(0).toString(16).padStart(16, "0")
}

let seed = 0x2545f491
const next = () => {
  seed = (Math.imul(seed, 1103515245) + 12345) >>> 0
  return seed / 2 ** 32
}

const angles = []
for (let i = -1440; i <= 1440; i++) angles.push((i / 4) * Math.PI / 180)
for (let i = -3600; i <= 3600; i += 7) angles.push(i * Math.PI / 180)
for (let i = 0; i < 2000; i++) angles.push((next() * 2 - 1) * 2 * Math.PI)
for (let k = -8; k <= 8; k++) for (const d of [-1e-9, 0, 1e-9]) angles.push(k * Math.PI / 4 + d)
for (let i = 0; i < 200; i++) angles.push((next() * 2 - 1) * 10 ** (next() * 6))
for (let i = 0; i < 100; i++) angles.push((next() * 2 - 1) * 10 ** (6 + next() * 300))
for (const n of [1, 2, 3, 5, 31, 32, 33, 64, 100, 1000, 65535, 333333, 524288]) angles.push(n * Math.PI / 2, -n * Math.PI / 2)
angles.push(0, -0, 1e-300, -1e-300, 2 ** -27, 1e-8, Number.MIN_VALUE, Number.MAX_VALUE, -Number.MAX_VALUE)

const lines = angles.map((x) => `${bits(x)} ${bits(Math.sin(x))} ${bits(Math.cos(x))}`)
writeFileSync(fileURLToPath(new URL("./trig.txt", import.meta.url)), lines.join("\n") + "\n")
