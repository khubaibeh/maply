import { Effect, Option, Ref } from "effect"
import type { Id } from "../domain/model.ts"
import type { EngineCore } from "../engine/engine.ts"
import type { Stage } from "../stage/stage.ts"
import { type Corners, type DragFrame, NotRecording, type Puts, type TurnFrame } from "./contract.ts"

export interface Recording<A> {
  readonly take: () => A
  readonly stop: () => void
}

export const makeRecorder = <A>(probe: string) =>
  Effect.map(Ref.make(Option.none<Recording<A>>()), (slot) => {
    const stopped = Effect.flatMap(Ref.getAndSet(slot, Option.none()), (old) =>
      Effect.sync(() =>
        Option.map(old, (recording) => {
          recording.stop()
          return recording.take()
        })
      ))
    return {
      start: (begin: () => Recording<A>) =>
        Effect.flatMap(stopped, () => Effect.flatMap(Effect.sync(begin), (recording) => Ref.set(slot, Option.some(recording)))),
      take: Effect.flatMap(stopped, Option.match({ onNone: () => Effect.fail(new NotRecording({ probe })), onSome: Effect.succeed })),
      drop: Effect.asVoid(stopped)
    }
  })

const patch = <F>(read: () => F, write: (next: F) => void, wrap: (original: F, live: () => boolean) => F) => {
  const original = read()
  let live = true
  const wrapped = wrap(original, () => live)
  write(wrapped)
  return () => {
    live = false
    if (read() === wrapped) write(original)
  }
}

const afterCompose = (stage: Stage, after: () => void) =>
  patch(() => stage["compose"], (next) => {
    stage["compose"] = next
  }, (compose, live) => () => {
    compose.call(stage)
    if (live()) after()
  })

const rgb = (hex: string) => [parseInt(hex.slice(1, 3), 16), parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(5, 7), 16)] as const

const near = (data: Uint8ClampedArray, i: number, want: ReturnType<typeof rgb>, within: number) =>
  Math.abs(data[i] - want[0]) < within && Math.abs(data[i + 1] - want[1]) < within && Math.abs(data[i + 2] - want[2]) < within

export const dragRecording = (stage: Stage): Recording<ReadonlyArray<DragFrame>> => {
  const frames: Array<DragFrame> = []
  const stop = afterCompose(stage, () => frames.push({ moving: stage["transformPreview"]() !== null, shown: stage.stats.shown }))
  return { take: () => frames, stop }
}

export const turnRecording = (stage: Stage, host: HTMLElement): Recording<ReadonlyArray<TurnFrame>> => {
  const frames: Array<TurnFrame> = []
  const stop = afterCompose(stage, () => {
    const box = host.querySelector(".ov-gesture")
    const turned = /rotate\(/.test(box?.parentElement?.getAttribute("transform") ?? "")
    const preview = stage["transformPreview"]()
    frames.push({
      moving: preview !== null,
      turned: preview !== null && !preview.moves,
      shown: stage.stats.shown,
      outline: box !== null && box.getAttribute("visibility") === "visible" && turned
    })
  })
  return { take: () => frames, stop }
}

export const blankRecording = (stage: Stage): Recording<ReadonlyArray<number>> => {
  const gaps: Array<number> = []
  const stop = patch(() => stage["choose"], (next) => {
    stage["choose"] = next
  }, (choose, live) => (range, variant, ox, oy) => {
    const plan = choose.call(stage, range, variant, ox, oy)
    if (live()) gaps.push(plan.gaps)
    return plan
  })
  return { take: () => gaps, stop }
}

export const coverageRecording = (stage: Stage, engine: EngineCore): Recording<ReadonlyArray<ReadonlyArray<string>>> => {
  const frames: Array<ReadonlyArray<string>> = []
  const solid = Array.from(engine.document.byId.values()).flatMap((element) =>
    element.type === "rect" || element.type === "circle" ? [element] : []
  )
  const stop = afterCompose(stage, () => {
    const view = engine.camera
    const k = view.zoom * stage["dpr"]
    const width = stage.canvas.width
    const height = stage.canvas.height
    const data = stage["ctx"].getImageData(0, 0, width, height).data
    const odd: Array<string> = []
    for (const element of solid) {
      const box = element.type === "circle"
        ? { x0: element.cx - element.r, y0: element.cy - element.r, x1: element.cx + element.r, y1: element.cy + element.r }
        : { x0: element.x, y0: element.y, x1: element.x + element.width, y1: element.y + element.height }
      const sx0 = Math.ceil((box.x0 - view.x) * k)
      const sy0 = Math.ceil((box.y0 - view.y) * k)
      const sx1 = Math.floor((box.x1 - view.x) * k)
      const sy1 = Math.floor((box.y1 - view.y) * k)
      if (sx0 < 0 || sy0 < 0 || sx1 > width || sy1 > height || sx1 - sx0 < 6 || sy1 - sy0 < 6) continue
      const want = rgb(element.fill)
      let hit = 0
      for (let y = sy0; y < sy1; y++) {
        for (let x = sx0; x < sx1; x++) if (near(data, (y * width + x) * 4, want, 6)) hit++
      }
      const area = element.type === "circle" ? Math.PI * (element.r * k) ** 2 : (sx1 - sx0) * (sy1 - sy0)
      const ratio = hit / area
      if (ratio < 0.85 || ratio > 1.15) odd.push(`${element.name} ${ratio.toFixed(2)}`)
    }
    frames.push(odd)
  })
  return { take: () => frames, stop }
}

const tail = (coords: ArrayLike<number> | undefined) => coords === undefined ? "" : Array.from(coords).slice(-2).join(",")

export const putsRecording = (stage: Stage, engine: EngineCore, id: Id): Recording<Puts> => {
  const port = stage["sync"].port
  const seen: Array<{ readonly chunks: number; readonly last: string }> = []
  const stop = patch(() => port.send, (next) => {
    port.send = next
  }, (send, live) => (message, transfer) => {
    if (live() && message.kind === "apply") {
      for (const plain of message.put) {
        if (plain.id === id && plain.type === "path") seen.push({ chunks: plain.path.length, last: tail(plain.path.at(-1)?.coords) })
      }
    }
    send.call(port, message, transfer)
  })
  return {
    take: () => {
      const element = engine.document.byId.get(id)
      const chunks = element?.type === "path" ? element.path.chunks : []
      return { seen, chunks: chunks.length, last: tail(chunks.at(-1)?.coords) }
    },
    stop
  }
}

export const liftHold = (stage: Stage): Recording<void> => {
  const sync = stage["sync"]
  const port = sync.port
  const unpatch = patch(() => port.send, (next) => {
    port.send = next
  }, (send, live) => (message, transfer) => {
    if (!live() || message.kind !== "tiles" || message.variant <= 0) send.call(port, message, transfer)
  })
  return {
    take: () => undefined,
    stop: () => {
      unpatch()
      sync["requested"].clear()
      stage.wake()
    }
  }
}

export const inkOf = (stage: Stage, box: Corners, color: string) => {
  const canvas = stage.canvas
  const rect = canvas.getBoundingClientRect()
  const scale = canvas.width / rect.width
  const x0 = Math.max(0, Math.round((box.x0 - rect.left) * scale))
  const y0 = Math.max(0, Math.round((box.y0 - rect.top) * scale))
  const x1 = Math.min(canvas.width, Math.round((box.x1 - rect.left) * scale))
  const y1 = Math.min(canvas.height, Math.round((box.y1 - rect.top) * scale))
  if (x1 <= x0 || y1 <= y0) return 0
  const data = stage["ctx"].getImageData(x0, y0, x1 - x0, y1 - y0).data
  const want = rgb(color)
  let hit = 0
  for (let i = 0; i < data.length; i += 4) if (near(data, i, want, 8)) hit++
  return hit / ((x1 - x0) * (y1 - y0))
}
