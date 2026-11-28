export type SyncTrigger =
  | "hint"
  | "visible"
  | "focus"
  | "pageshow"
  | "resume"
  | "timer"
  | "gesture-end"
  | "reloaded"
  | "manual";

export interface Follower {
  readonly lastSeq: number;
  readonly pendingSeq: number;
  readonly generation: number;
  readonly running: boolean;
  readonly again: boolean;
  readonly deferred: boolean;
  note(seq: number): void;
  begin(): boolean;
  bulkAllowed(members: number, bytes: number): boolean;
  inline(members: number, bytes: number): boolean;
  advance(seq: number, generation: number): void;
  defer(): void;
  end(): boolean;
  reset(seq: number, generation: number): void;
}
