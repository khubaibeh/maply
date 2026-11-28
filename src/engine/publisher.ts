import type { ChangeSet } from "../domain/model.ts"
import type { Direction } from "./document.ts"
import type { SelectionRef } from "./session.ts"
import { allTopics, type TopicMask } from "./topics.ts"

export interface Commit {
  readonly generation: number
  readonly revision: number
  readonly changeSet: ChangeSet
  readonly direction: Direction
  readonly selection: SelectionRef
  readonly invalidated: TopicMask
}

export type SceneChange =
  | { readonly kind: "commit"; readonly commit: Commit }
  | { readonly kind: "remote"; readonly revision: number; readonly changeSet: ChangeSet }
  | { readonly kind: "load"; readonly generation: number }

export type FrameScheduler = (run: () => void) => () => void

export const animationFrames: FrameScheduler = (run) => {
  if (typeof requestAnimationFrame === "function") {
    const handle = requestAnimationFrame(run)
    return () => cancelAnimationFrame(handle)
  }
  const handle = setTimeout(run, 16)
  return () => clearTimeout(handle)
}

interface FrameListener {
  readonly topics: TopicMask
  readonly listener: (changed: TopicMask) => void
}

const remove = <A>(list: Array<A>, item: A): void => {
  const at = list.indexOf(item)
  if (at >= 0) list.splice(at, 1)
}

export class Publisher {
  pending: TopicMask = 0
  private drivers = 0
  private cancel: (() => void) | null = null
  private frames: Array<FrameListener> = []
  private commits: Array<(commit: Commit) => void> = []
  private scenes: Array<(change: SceneChange) => void> = []
  private wakers: Array<() => void> = []
  private settlers: Array<() => void> = []
  private settling = false
  private closed = false
  private readonly tick = () => {
    this.cancel = null
    this.flush()
  }

  private readonly schedule: FrameScheduler
  private readonly invalidate: (topics: TopicMask) => void
  private readonly report: (error: unknown) => void

  constructor(
    schedule: FrameScheduler,
    invalidate: (topics: TopicMask) => void,
    report: (error: unknown) => void
  ) {
    this.schedule = schedule
    this.invalidate = invalidate
    this.report = report
  }

  mark(topics: TopicMask): void {
    if (topics === 0 || this.closed) return
    this.pending |= topics
    this.invalidate(topics)
    if (this.drivers === 0) {
      if (this.cancel === null) this.cancel = this.schedule(this.tick)
      return
    }
    const wakers = this.wakers
    for (let i = 0; i < wakers.length; i++) wakers[i]!()
  }

  commit(commit: Commit): void {
    const commits = this.commits
    for (let i = 0; i < commits.length; i++) {
      try {
        commits[i]!(commit)
      } catch (error) {
        this.report(error)
      }
    }
    this.scene({ kind: "commit", commit })
    this.mark(commit.invalidated)
  }

  remote(revision: number, changeSet: ChangeSet): void {
    this.scene({ kind: "remote", revision, changeSet })
  }

  private scene(change: SceneChange): void {
    const scenes = this.scenes
    for (let i = 0; i < scenes.length; i++) {
      try {
        scenes[i]!(change)
      } catch (error) {
        this.report(error)
      }
    }
  }

  flush(): void {
    const changed = this.pending
    if (changed === 0) return
    this.pending = 0
    const frames = this.frames
    for (let i = 0; i < frames.length; i++) {
      const entry = frames[i]!
      const hit = entry.topics & changed
      if (hit === 0) continue
      try {
        entry.listener(hit)
      } catch (error) {
        this.report(error)
      }
    }
  }

  settle(): void {
    if (this.settling) return
    this.settling = true
    try {
      const settlers = this.settlers
      for (let i = 0; i < settlers.length; i++) settlers[i]!()
    } finally {
      this.settling = false
    }
  }

  attachDriver(wake: () => void = () => {}, settle: () => void = () => {}): () => void {
    this.drivers++
    this.wakers.push(wake)
    this.settlers.push(settle)
    if (this.cancel !== null) {
      this.cancel()
      this.cancel = null
    }
    let attached = true
    return () => {
      if (!attached) return
      attached = false
      this.drivers--
      this.wakers = this.wakers.filter((entry) => entry !== wake)
      this.settlers = this.settlers.filter((entry) => entry !== settle)
      if (this.drivers === 0 && this.pending !== 0 && !this.closed) this.cancel = this.schedule(this.tick)
    }
  }

  onCommit(listener: (commit: Commit) => void): () => void {
    this.commits.push(listener)
    return () => remove(this.commits, listener)
  }

  onScene(listener: (change: SceneChange) => void): () => void {
    this.scenes.push(listener)
    return () => remove(this.scenes, listener)
  }

  onFrame(topics: TopicMask, listener: (changed: TopicMask) => void): () => void {
    const entry = { topics, listener }
    this.frames.push(entry)
    return () => remove(this.frames, entry)
  }

  reset(generation: number): void {
    this.scene({ kind: "load", generation })
    this.mark(allTopics)
  }

  close(): void {
    this.closed = true
    this.cancel?.()
    this.cancel = null
    this.pending = 0
    this.frames = []
    this.commits = []
    this.scenes = []
  }
}
