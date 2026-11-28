import type { Element, Id, PathChunk } from "../model.ts";
import type { ProjectId } from "../project/store.ts";

export interface PageKey {
  readonly project: ProjectId;
  readonly incarnation: string;
  readonly page: number;
}

export interface ElementPage {
  readonly key: PageKey;
  readonly format: 1;
  readonly version: number;
  readonly data: ArrayBuffer;
}

export interface PayloadRef {
  readonly element: Id;
  readonly chunk: number;
  readonly version: number;
}

interface PayloadEntry extends PayloadRef {
  readonly offset: number;
  readonly length: number;
}

export interface PayloadPage {
  readonly key: PageKey;
  readonly format: 1;
  readonly version: number;
  readonly entries: ReadonlyArray<PayloadEntry>;
  readonly liveBytes: number;
  readonly data: ArrayBuffer;
}

export interface PageLimits {
  readonly pageElements: 64;
  readonly pageBytes: 65_536;
  readonly chunkBytes: 16_384;
  readonly inlineText: 1024;
  readonly compactBelow: 0.5;
  readonly compactPages: 2;
}

export interface Locator {
  readonly pageOf: ReadonlyMap<Id, number>;
  readonly members: ReadonlyMap<number, ReadonlyArray<Id>>;
  readonly payloadPageOf: ReadonlyMap<string, number>;
  readonly openPage: number;
  readonly openPayloadPage: number;
}

export interface Corrupt {
  readonly kind: "corrupt";
  readonly page: number;
  readonly reason: "framing" | "offsets" | "tag" | "number" | "string" | "ref" | "version";
}

export interface DecodedPage {
  readonly kind: "page";
  readonly elements: ReadonlyArray<Element>;
  readonly refs: ReadonlyArray<PayloadRef>;
}

export interface ChunkLookup {
  chunk(ref: PayloadRef): PathChunk | null;
}

export interface PageCodec {
  readonly limits: PageLimits;
  bound(element: Element): number;
  encodePage(members: ReadonlyArray<Element>): ArrayBuffer;
  encodePayload(chunks: ReadonlyArray<readonly [PayloadRef, PathChunk]>): ArrayBuffer;
  decodePage(page: ElementPage, chunks: ChunkLookup): DecodedPage | Corrupt;
  decodePayload(page: PayloadPage): ReadonlyMap<string, PathChunk> | Corrupt;
}
