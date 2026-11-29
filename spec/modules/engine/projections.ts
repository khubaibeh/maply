import type { CanvasFrame, ElementType, Id, NameIssue, Point, Rect } from "../model.ts";
import type { EngineMode } from "./access.ts";
import type { DocumentRead } from "./document.ts";
import type { IndexRead } from "./indexes.ts";
import type { TopicName } from "./publisher.ts";
import type { Guide, Session, View } from "./session.ts";

interface Versioned {
  readonly generation: number;
  readonly revision: number;
}

type Mixed<Value> = { readonly kind: "same"; readonly value: Value } | { readonly kind: "mixed" };

export type SliceTopic = Exclude<TopicName, "rows">;

export interface Slices {
  readonly doc: Versioned & {
    readonly name: string;
    readonly canvas: CanvasFrame;
    readonly total: number;
    readonly types: Readonly<Record<ElementType, number>>;
    readonly issueCount: number;
    readonly minSize: { readonly width: number; readonly height: number };
  };
  readonly selection: Versioned & {
    readonly size: number;
    readonly primary: Id | null;
    readonly box: Rect | null;
    readonly locked: boolean;
  };
  readonly summary: Versioned & {
    readonly ready: boolean;
    readonly fields: Readonly<Record<string, Mixed<string | number | boolean>>>;
  };
  readonly camera: Versioned & View;
  readonly hover: Versioned & { readonly id: Id | null };
  readonly gesture: Versioned & {
    readonly active: boolean;
    readonly kind: string | null;
    readonly box: Rect | null;
    readonly guides: ReadonlyArray<Guide>;
  };
  readonly grid: Versioned & {
    readonly headers: ReadonlyArray<string>;
    readonly rowCount: number;
  };
  readonly resources: Versioned & {
    readonly fontsReady: boolean;
    readonly pendingImages: number;
  };
  readonly access: Versioned & { readonly mode: EngineMode };
  readonly points: Versioned & PointsInfo & { readonly editorRevision: number };
}

export type PointActionName =
  | "corner"
  | "smooth"
  | "symmetric"
  | "retract"
  | "pull-in"
  | "pull-out"
  | "add"
  | "curve"
  | "straighten"
  | "delete"
  | "delete-fit"
  | "open"
  | "join"
  | "close"
  | "continue"
  | "delete-segments"
  | "transform"
  | "independent"
  | "independent-bend";

export interface PointsInfo {
  readonly active: boolean;
  readonly target: Id | null;
  readonly total: number;
  readonly anchors: number;
  readonly segments: number;
  readonly mode: "corner" | "smooth" | "symmetric" | "mixed" | null;
  readonly point: Point | null;
  readonly box: Rect | null;
  readonly handle: (Point & { readonly side: "in" | "out" }) | null;
  readonly disabled: Readonly<Record<PointActionName, string | null>>;
  readonly deleteNote: string | null;
  readonly fit: { readonly open: boolean; readonly fallback: boolean };
  readonly boxOn: boolean;
  readonly independent: boolean;
  readonly independentBend: boolean;
  readonly breaks: boolean;
  readonly summary: string;
  readonly focus: string;
}

export interface SliceRequest<T extends SliceTopic> {
  readonly generation: number;
  readonly topic: T;
}

export interface RowFilter {
  readonly search: string;
  readonly types: ReadonlyArray<ElementType>;
  readonly issuesOnly: boolean;
}

export interface RowsRequest {
  readonly generation: number;
  readonly filter: RowFilter;
  readonly start: number;
  readonly count: number;
}

interface Row {
  readonly id: Id;
  readonly name: string;
  readonly type: ElementType;
  readonly issues: ReadonlyArray<NameIssue>;
  readonly visible: boolean;
  readonly locked: boolean;
  readonly selected: boolean;
}

interface RowWindow extends Versioned {
  readonly total: number;
  readonly start: number;
  readonly rows: ReadonlyArray<Row>;
}

export interface CellsRequest {
  readonly generation: number;
  readonly rowStart: number;
  readonly rowCount: number;
  readonly colStart: number;
  readonly colCount: number;
}

interface CellWindow extends Versioned {
  readonly rowStart: number;
  readonly colStart: number;
  readonly cells: ReadonlyArray<ReadonlyArray<string>>;
}

export interface RowOrder {
  order(filter: RowFilter): ReadonlyArray<Id>;
}

export interface Projections extends RowOrder {
  readonly limits: { readonly rows: number; readonly cells: number };
  get<T extends SliceTopic>(topic: T): Slices[T];
  rows(request: RowsRequest): RowWindow;
  cells(request: CellsRequest): CellWindow;
  view(): Slices;
}

interface SceneRead {
  readonly document: DocumentRead;
  readonly indexes: IndexRead;
  readonly session: Pick<Session, "selection" | "hovered" | "gesture">;
  readonly camera: View;
}

export interface Scene {
  readonly read: SceneRead;
}
