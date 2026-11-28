import type { EditError } from "./commands.ts";

export type EngineMode = "loading" | "ready" | "read-only" | "closed";

export type Need = "read" | "point" | "select" | "edit";

type Phase = "idle" | "planning" | "dispatching";

export interface Access {
  readonly mode: EngineMode;
  readonly phase: Phase;
  set(mode: EngineMode): void;
  close(): void;
  enter(phase: Exclude<Phase, "idle">): void;
  leave(): void;
  check(need: Need): EditError | null;
}
