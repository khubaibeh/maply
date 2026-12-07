export class MaxHeap {
  private values = new Float64Array(64)
  private slots = new Int32Array(64)
  private stamps = new Int32Array(64)
  private size = 0
  private current = new Int32Array(64)
  private nextStamp = 1
  private heaped = true
  live = 0
  stale = 0

  private ensureSlot(slot: number): void {
    if (slot < this.current.length) return
    const grown = new Int32Array(Math.max(slot + 1, this.current.length * 2))
    grown.set(this.current)
    this.current = grown
  }

  private ensureSize(): void {
    if (this.size < this.values.length) return
    const n = this.values.length * 2
    const values = new Float64Array(n)
    values.set(this.values)
    const slots = new Int32Array(n)
    slots.set(this.slots)
    const stamps = new Int32Array(n)
    stamps.set(this.stamps)
    this.values = values
    this.slots = slots
    this.stamps = stamps
  }

  private swap(i: number, j: number): void {
    const v = this.values[i]!
    this.values[i] = this.values[j]!
    this.values[j] = v
    const s = this.slots[i]!
    this.slots[i] = this.slots[j]!
    this.slots[j] = s
    const t = this.stamps[i]!
    this.stamps[i] = this.stamps[j]!
    this.stamps[j] = t
  }

  private up(i: number): void {
    while (i > 0) {
      const parent = (i - 1) >> 1
      if (this.values[parent]! >= this.values[i]!) return
      this.swap(i, parent)
      i = parent
    }
  }

  private down(i: number): void {
    for (;;) {
      const l = i * 2 + 1
      const r = l + 1
      let best = i
      if (l < this.size && this.values[l]! > this.values[best]!) best = l
      if (r < this.size && this.values[r]! > this.values[best]!) best = r
      if (best === i) return
      this.swap(i, best)
      i = best
    }
  }

  private isLive(i: number): boolean {
    return this.current[this.slots[i]!] === this.stamps[i]
  }

  private push(slot: number, value: number): number {
    this.ensureSlot(slot)
    if (this.current[slot] !== 0) this.stale++
    else this.live++
    const stamp = this.nextStamp++
    this.current[slot] = stamp
    this.ensureSize()
    const i = this.size++
    this.values[i] = value
    this.slots[i] = slot
    this.stamps[i] = stamp
    return i
  }

  private heapify(): void {
    for (let i = (this.size >> 1) - 1; i >= 0; i--) this.down(i)
    this.heaped = true
  }

  append(slot: number, value: number): void {
    this.push(slot, value)
    this.heaped = false
  }

  set(slot: number, value: number): void {
    const i = this.push(slot, value)
    if (this.heaped) this.up(i)
    else this.heapify()
    this.compactIfStale()
  }

  remove(slot: number): void {
    if (slot >= this.current.length || this.current[slot] === 0) return
    this.current[slot] = 0
    this.live--
    this.stale++
    this.compactIfStale()
  }

  peek(): number {
    if (!this.heaped) this.heapify()
    while (this.size > 0 && !this.isLive(0)) {
      this.size--
      this.stale--
      if (this.size > 0) {
        this.values[0] = this.values[this.size]!
        this.slots[0] = this.slots[this.size]!
        this.stamps[0] = this.stamps[this.size]!
        this.down(0)
      }
    }
    return this.size === 0 ? 0 : this.values[0]!
  }

  clear(): void {
    this.size = 0
    this.live = 0
    this.stale = 0
    this.heaped = true
    this.current.fill(0)
  }

  private compactIfStale(): void {
    if (this.stale <= this.live || this.stale < 64) return
    let w = 0
    for (let i = 0; i < this.size; i++) {
      if (!this.isLive(i)) continue
      this.values[w] = this.values[i]!
      this.slots[w] = this.slots[i]!
      this.stamps[w] = this.stamps[i]!
      w++
    }
    this.size = w
    this.stale = 0
    this.heapify()
  }
}
