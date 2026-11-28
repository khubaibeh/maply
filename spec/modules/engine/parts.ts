import type { Part } from "../_decorators.ts";
import type { Access as AccessPart } from "./access.ts";
import type { Document as DocumentPart } from "./document.ts";
import type { History as HistoryPart } from "./history.ts";
import type { Indexes as IndexesPart } from "./indexes.ts";
import type { Projections as ProjectionsPart, Scene as ScenePart } from "./projections.ts";
import type { Publisher as PublisherPart } from "./publisher.ts";
import type { Camera as CameraPart, Session as SessionPart } from "./session.ts";

export declare const Document: Part<DocumentPart>;
export declare const Indexes: Part<IndexesPart>;
export declare const History: Part<HistoryPart>;
export declare const Session: Part<SessionPart>;
export declare const Camera: Part<CameraPart>;
export declare const Access: Part<AccessPart>;
export declare const Projections: Part<ProjectionsPart>;
export declare const Scene: Part<ScenePart>;
export declare const Publisher: Part<PublisherPart>;
