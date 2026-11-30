import type { EditError } from "./commands.ts"

export const engineModes = ["loading", "ready", "read-only", "closed"] as const

export type EngineMode = typeof engineModes[number]

export type Need = "read" | "point" | "select" | "edit"

export type Phase = "idle" | "planning" | "dispatching"

export const Errors = {
  busy: { kind: "busy" },
  stale: { kind: "stale" },
  owner: { kind: "read-only" },
  loading: { kind: "loading" },
  closed: { kind: "closed" },
  readOnly: { kind: "read-only" }
} as const satisfies Record<string, EditError>

export class Access {
  mode: EngineMode = "loading"
  phase: Phase = "idle"
  private depth = 0

  set(mode: EngineMode): void {
    if (this.mode === "closed") return
    this.mode = mode
  }

  close(): void {
    this.mode = "closed"
  }

  enter(phase: Exclude<Phase, "idle">): void {
    this.depth++
    this.phase = phase
  }

  leave(): void {
    this.depth--
    if (this.depth <= 0) {
      this.depth = 0
      this.phase = "idle"
    }
  }

  check(need: Need): EditError | null {
    switch (this.mode) {
      case "closed":
        return Errors.closed
      case "ready":
        return null
      case "read-only":
        return need === "edit" ? Errors.readOnly : null
      case "loading":
        return need === "read" ? null : Errors.loading
    }
  }
}
