import type { Part } from "../_decorators.ts";
import type { EngineControllerClient } from "../engine/engine.ts";
import type { ProjectBus as ProjectBusPart, PageLifecycle as PageLifecyclePart, SaveQueue as SaveQueuePart } from "./bus.ts";
import type { Follower as FollowerPart } from "./follower.ts";
import type { Drafts as DraftsPart, Ownership as OwnershipPart } from "./ownership.ts";
import type { ProjectStore as ProjectStorePart } from "./store.ts";

export declare const Ownership: Part<OwnershipPart>;
export declare const Drafts: Part<DraftsPart>;
export declare const Follower: Part<FollowerPart>;
export declare const ProjectStore: Part<ProjectStorePart>;
export declare const ProjectBus: Part<ProjectBusPart>;
export declare const PageLifecycle: Part<PageLifecyclePart>;
export declare const SaveQueue: Part<SaveQueuePart>;
export declare const EngineControl: Part<EngineControllerClient>;
