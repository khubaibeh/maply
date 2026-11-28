import type { Part } from "../_decorators.ts";
import type { EngineClient } from "../engine/engine.ts";
import type { ProjectBus as ProjectBusPart } from "../project/bus.ts";
import type { Ownership as OwnershipPart } from "../project/ownership.ts";
import type { PageCodec as PageCodecPart } from "./pages.ts";
import type { Reader as ReaderPart } from "./reads.ts";
import type {
  Compactor as CompactorPart,
  Dirty as DirtyPart,
  Locations as LocationsPart,
  SaveClock as SaveClockPart,
  Writer as WriterPart,
} from "./saves.ts";

export declare const Dirty: Part<DirtyPart>;
export declare const SaveClock: Part<SaveClockPart>;
export declare const Writer: Part<WriterPart>;
export declare const Locations: Part<LocationsPart>;
export declare const Compactor: Part<CompactorPart>;
export declare const PageCodec: Part<PageCodecPart>;
export declare const Reader: Part<ReaderPart>;
export declare const Ownership: Part<OwnershipPart>;
export declare const ProjectBus: Part<ProjectBusPart>;
export declare const EngineView: Part<EngineClient>;
