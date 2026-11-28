import type { Task } from "../_decorators.ts";
import type { ProjectId } from "./store.ts";

export type OwnerState = "opening" | "owner" | "handing-off" | "follower" | "taking-over" | "removed" | "closed";

export interface TakeoverRequest {
  readonly project: ProjectId;
  readonly requestId: string;
  readonly targetEpoch: number;
}

export type Granted = "owner" | "follower" | "unsupported";

export type TakeoverResult = "granted" | "cancelled" | "declined";

export interface Ownership {
  readonly project: ProjectId | null;
  readonly state: OwnerState;
  readonly epoch: number;
  readonly incarnation: string;
  readonly token: number;
  open(project: ProjectId): Task<Granted>;
  request(): TakeoverRequest;
  granted(): Task<TakeoverResult>;
  cancel(): void;
  set(state: OwnerState): void;
  release(): void;
  close(): void;
}

export interface Drafts {
  seal(token: number): ReadonlyArray<string>;
}
