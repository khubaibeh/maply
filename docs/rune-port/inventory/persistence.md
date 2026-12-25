# Persistence and I/O formats

Sources: `apps/web/src/persistence/`, `apps/web/src/transfer/`, `apps/web/src/demos/`, `stage/camera/cameraStore.ts`, `App.ts`, `visit.ts`.

The native port needs a storage backend in place of IndexedDB. PER-01..PER-12 describe the web behavior to keep (autosave, crash safety, one writer per project). The binary page codec (PER-05) and the file formats (IO-01..IO-06) must stay byte compatible so files move between the two apps.

## PER-01 Storage backends

| Backend | Key or name | Content | Source |
| --- | --- | --- | --- |
| IndexedDB | db "mappd", version 3 | projects, see PER-02 | `persistence/service.ts:100`, `format/records.ts:105` |
| localStorage | `mappd:theme` | "light" or "dark" (absent = system) | `App.ts:200` |
| localStorage | `mappd:panel` | "closed" when panels are hidden | `App.ts:209, 297` |
| localStorage | `mappd:last-visit` | en-CA date of last visit ping (NET-02, deferred by user) | `visit.ts:6-8` |
| localStorage | `mappd:project` | last opened project id | `persistence/workspace.ts:12, 39` |
| localStorage | `mappd:demo:starry-night` | project id made from the demo | `persistence/workspace.ts:13, 99` |
| localStorage | `mappd:camera:<project>` | JSON `{x, y, zoom}` (zoom clamped), written 500ms after the last move | `stage/camera/cameraStore.ts:5-93` |
| Web Locks | `mappd:project:<id>` | exclusive owner lock per project | `persistence/ownership.ts:33` |
| BroadcastChannel | "mappd" | hints between tabs (PER-09) (deferred by user) | `persistence/service.ts:121` |
| URL query | `?starry-night-demo=true` | opens the demo | `demos/starryNight.ts:12-22` |

## PER-02 IndexedDB object stores (`persistence/format/records.ts`)

| Store | Key path | Record |
| --- | --- | --- |
| heads | project | `HeadRecord {project, incarnation, epoch, seq, nextPage, nextPayloadPage}` |
| meta | project | `MetaRecord {project, name, canvas: {x,y,width,height,color}, headers: string[], blocks, view: {x,y,zoom}, assets: string[] (blob hashes), savedAt (ms), count?}` |
| pages | [project, incarnation, page] | `PageRecord {project, incarnation, page, format: 1, version, data: ArrayBuffer}` (PER-05) |
| payloads | [project, incarnation, page] | `PayloadRecord` = PageRecord + `entries: PayloadEntry[]`, `liveBytes` (PER-06) |
| slots | [project, incarnation, slot] | `SlotRecord {project, incarnation, slot = seq % 256, seq, bytes, keys: SlotKey[], removed: Id[], maintenance}` or `{..., reload: true}` |
| grid | [project, incarnation, block] | `GridRecord {project, incarnation, block, rows: string[][]}` (256 rows per block) |
| blobs | hash | `BlobRecord {hash (sha-256 hex), type (mime), bytes: ArrayBuffer, at (ms)}` |

- `SlotKey`: page {page, version, bytes, deleted} | payload {page, version, bytes, deleted} | grid {block, bytes, deleted} | meta {bytes}. Key cost 48 bytes (meta 24).
- Limits `storeLimits`: slots 256, slotBytes 65,536, readRecords 1000, readBytes 262,144, bridgeKeys 1000, gridRows 256, payloadBytes 33,554,432.
- Migration: `upgrade` only creates missing stores (`records.ts:107-118`); no data migration exists. A blocked open (other tab on old version) calls `blocked(true)` → App shows "open in another tab" state.
- `incarnation` = random id per project creation; `epoch` rises on every owner claim (fencing); `seq` rises per save.

## PER-03 Save pipeline (`persistence/saves.ts`, `scheduler.ts`)

- Each engine commit marks ids dirty (`Dirty.mark`, `saves.ts:100-120`). Meta is marked on canvas or name change, adds or removes, image changes, and grid changes.
- Timing `saveTiming`: idle 300ms, max 2000ms since the oldest edit, slice 1ms, batch 32 requests, step 16ms. Tick every 100ms; no save during a live gesture (`core.gestureActive()`).
- `freeze` groups dirty ids by page (max 64 elements and 65,536 bytes per page; overflow splits to new pages), collects new payloads (path chunks, long texts) and the grid.
- `writeTarget` runs one readwrite transaction over heads, meta, pages, payloads, slots, grid. It first reads the head and aborts as "fenced" if epoch or incarnation changed. Then it writes payload pages (packed to ≤ 65,536 bytes), element pages, deletes emptied pages, grid blocks (and deletes extra blocks), meta (`blocks` = block count), one slot record listing the keys (or `reload: true` when > 1000 keys or > 65,536 bytes), and the new head with `seq + 1`. Writes trickle in steps so the UI stays smooth.
- After success: post hint "saved"; on fenced: become follower.
- Compaction (`planCompaction`): when idle 5000ms with no dirty state, merge up to 2 payload pages whose live bytes < 50% into one new page.
- Close or switch project: up to 8 save rounds; if edits keep coming, error "unsaved".
- Page hide / visibility hidden → flush; `freeze` event → flush then become follower; `versionchange` → flush, close db, read only.

## PER-04 Load (`persistence/reads.ts`)

- `readSnapshot`: read head + meta + grid, then all payload and element pages in batches (≤ 1000 records, ≤ 262,144 bytes), then replay slot "bridges" written in the meantime (≤ 8 rounds). Retries up to 20 times with 300ms quiet waits; else error "busy".
- Build: decode payloads, decode pages, rebuild the `Locator` (page of each id, payload refcounts, text versions), join grid blocks up to `meta.blocks`, `normalizeGrid`, repair path node modes (count shown in a notice). Missing meta → name "Untitled", default canvas.
- Errors: `StorageError.reason` ∈ io, busy, corrupt, install-rejected, not-owner, fenced, unsaved, not-created. Corrupt reasons: framing, offsets, tag, number, string, ref, version, flags, meta, alias, grammar.

## PER-05 Element page binary format (`persistence/format/codec.ts:240-506`)

Little endian. Strings are u32 length + UTF-16 code units.

```
u32 magic 0x5050414D ("MAPP")  u8 format = 1  u8 0  u16 count (≤ 64)  u16 tableSize
tableSize × str                    shared strings: fills, strokes, asset ids (index 0xFFFF = inline)
count × u32 offset                 element start offsets, ascending
per element:
  u8 type (rect 0, circle 1, path 2, text 3, image 4)
  u8 flags: 1 locked, 2 visible, 4 bindable, 8 path closed, 16 has rotation (rect/text/image only)
  str id, str name, str orderKey
  rect:   f64 x, y, width, height; ref fill; ref stroke; f64 strokeWidth; [f64 rotation]
  circle: f64 cx, cy, r; ref fill; ref stroke; f64 strokeWidth
  path:   f64 x, y; ref fill; ref stroke; f64 strokeWidth; u32 chunkCount; chunkCount × (f64 chunkId, f64 version, u32 segments)
  text:   f64 x, y, width, height, fontSize; ref fill; u8 mode; mode 0: str text | mode 1: f64 version, u32 length (payload); [f64 rotation]
  image:  f64 x, y, width, height; u8 hasAsset; [ref assetId]; f64 crop x, y, width, height; [f64 rotation]
ref = u16 table index, or 0xFFFF followed by str
```

- Text goes to a payload when `length × 2 > 1024` bytes (`pageLimits.inlineText`).
- Positions may come from a separate array (`at`) so moves do not copy elements.
- On read, rotation is normalized and dropped at 0; non-finite numbers fail.

## PER-06 Payload page format (`codec.ts:513-598`)

- Entries are 8-byte aligned. `PayloadEntry {element, chunk, version, offset, length}` lives in the record, not the bytes.
- Text entry: `u32 0xFFFFFFFF, u32 length, length × u16`. Chunk id is 0.
- Path chunk entry: `u32 count, u32 flags (1 = has meta), count × 6 × f64 coords, count × u8 tags, [count × u8 meta]`. Size check: exactly `8 + 50·count` with meta, ≥ `8 + 49·count` without.
- Payload key = `element \0 chunk \0 version`. Chunks are shared across saves while their id and version stay the same.

## PER-07 Ownership and tabs (`ownership.ts`, `takeover.ts`, `state.ts`)

- Status: deferred by user. The native app stays single instance for now. A multi-tab or multi-window flow comes later.

- Open: try `navigator.locks.request(name, {ifAvailable: true})`. Got it → owner (claim: epoch + 1). Else → follower (read only).
- Roles: owner, follower, taking-over, handing-off, removed. `TabStatus` for UI: none, closed, owner, handing-off, taking-over, follower {moved, behind}, removed.
- Take over (follower clicks "Edit here"): post `takeover {requestId, targetEpoch}`, wait for the lock. The owner flushes, becomes a follower and posts `handoff released` (or `failed`). The new owner reloads a fresh snapshot, claims, and turns editable. Results: granted, cancelled, declined, failed {removed, handoff-failed, corrupt, busy, closed, storage}.
- No Web Locks API → error `LocksUnavailable` (App shows a notice).

## PER-08 Follow mode (`follow.ts`, `follower.ts`)

- Status: deferred by user. The native app stays single instance for now. A multi-tab or multi-window flow comes later.

- Followers poll every 5000ms (and on hint, visible, focus, pageshow, resume). `readChanges` reads slots since the base head; gap (> 256 saves, reload slot, other incarnation, > 1000 records or > 262,144 bytes) → full reload.
- Patch: decode changed pages and payloads, compute removed ids, meta name and canvas, grid. Up to 2000 changes apply inline (`applyRemote`); more go through a sliced `prepare` / `install`. Busy → retry after 200ms.
- `synced` = "patch" | "reload" shows in the UI as "Updated from another tab".

## PER-09 Tab hints (BroadcastChannel "mappd", `state.ts:32-36`)

- Status: deferred by user. The native app stays single instance for now. A multi-tab or multi-window flow comes later.

- `{kind: "saved", project, incarnation, epoch, seq}`
- `{kind: "deleted", project}`
- `{kind: "takeover", project, requestId, targetEpoch}`
- `{kind: "handoff", project, requestId, result: "released" | "failed"}`

## PER-10 Blobs (`persistence/blobs.ts`)

- Image bytes keyed by SHA-256 hex. `putBlob` refreshes `at` when present. `collectBlobs` deletes blobs not used by any project meta nor the live document, after a grace of 600,000ms (10 min).

## PER-11 Catalog and workspace (`catalog.ts`, `workspace.ts`)

- List = all meta records → `{project, name, savedAt, count}`. Rename edits meta. Delete removes head, meta and all ranged records, then posts "deleted".
- Project ids `p_<random>`; `randomId` = 12 random bytes in base 36.
- Startup pick (`makeWorkspace`): fresh "blank" → new "Untitled" (or "Untitled N"); "demo" → "Demo 50,000" with 50,000 random elements on a 10,000 canvas; "copy" → "NAME copy"; "starry-night" → saved demo project or load the demo file; else last project, else newest by `savedAt`, else a new blank.
- `adoptProject` (opened file): stores images as blobs, creates a project, writes its camera.
- Default canvas: see engine.md ENG-13 (`defaultCanvas`).

## PER-12 Persistence client API (`persistence/service.ts:63-82`)

status, onStatus, create, open → opened {state, repaired, gridNotices} | removed | corrupt, close, save, flush, maintain, follow, takeOver, cancelTakeover, page(event), list, remove, rename, putBlob, getBlob, collect. All calls that change state take a single permit lock.

## IO-01 Project file `.mappd` (`transfer/projectFile.ts`)

- Zip archive (PER-13) with:
  - `mappd.json` (deflate): `{kind: "mappd-project", format: 1 | 2, app: "mappd-web", name, canvas: {x,y,width,height,color}, grid: {headers, rows}, camera?: {x,y,zoom}, shapes: N, images: [{hash, type, bytes}]}`. Format 2 only when a shape has `rotation`; reader accepts ≤ 2, newer → error "newer".
  - `elements.jsonl` (deflate): one JSON shape per line, in stack order (IO-02).
  - `assets/<sha256>` (store): image bytes.
- Limits: file 1 GiB, 100,000 entries, entry 512 MiB, total 2 GiB.
- Read checks: manifest shape, line count = `shapes`, each image size, hash and header type, pixel count ≤ 268,435,456. Elements get ids `e0..` and `sequentialKeys` order keys; missing names get defaults; unknown image hashes are unlinked (asset null). Errors: not-project, newer, broken, too-big (`ProjectFileError`), `ShapeTooBig` (payload > 33,554,432 bytes).
- File name: `fileStem(name)` = non `[A-Za-z0-9_-]` runs → "_", fallback "mappd-project"; extension `.mappd`.

## IO-02 Shape JSON (`transfer/shape.ts`)

- Common: `type, name, locked, visible`, plus `rotation` for rect, text, image when set.
- rect: `x y width height fill stroke strokeWidth bindable`; circle: `cx cy r fill stroke strokeWidth bindable`; path: `x y path: {tags[], coords[] (6 per tag), meta[]} closed fill stroke strokeWidth bindable`; text: `x y width height text fontSize fill bindable: false`; image: `x y width height assetId (string|null) crop {x y width height ∈ [0,1]} bindable: false`.
- Paint = "none" or `#rrggbb` / `#rrggbbaa` lowercase. Sizes ≥ 0. fontSize > 0. Paths are normalized and must pass `pathFault`. Legacy form without `meta` is accepted by `parseLegacyShape`.

## IO-03 SVG export and import (`transfer/svgExport.ts`, `svgImport.ts`, `svgFormat.ts`, `xml.ts`)

- Root: `<svg xmlns viewBox width height data-mappd-format="1" data-mappd-name data-mappd-canvas="x y w h color">`. Optional `<rect data-mappd-role="background">` with the canvas color.
- `<defs>`: `<image id="mappd-img-HASH" href="data:TYPE;base64,...">` and one `<clipPath id="mappd-clip-N">` per text.
- Shapes exported: visible ones plus hidden bindable ones (`display="none"`). Flags `data-mappd-locked`, `data-mappd-bindable`.
- Identity: `id="NAME"` when bindable, unique, no name error and no forbidden chars; else `data-name` (escaped). `idProblemNames` lists names that miss an id (shown in the export dialog).
- rect → `<rect>` (+ `<line data-mappd-role="stroke-line">` for zero-width or zero-height stroked rects); circle → `<circle>`; path → `<path d transform="translate(x y)" fill-rule="evenodd" stroke-linecap="round" stroke-linejoin="round" data-mappd-meta="hex digits">`; text → `<text clip-path font-size font-family="system-ui, sans-serif" xml:space="preserve" data-mappd-box data-mappd-text>` with one `<tspan>` per wrapped line (line step 1.25 × font size, baseline at ascent); image → nested `<svg viewBox=crop preserveAspectRatio="none"><use href="#mappd-img-HASH"/></svg>`, or a missing-image group (fill `#d8dbe2`, cross stroke `#9aa0ac`). Rotation → `transform="rotate(deg cx cy)"`.
- Data escaping: backslash and forbidden XML chars → `\uXXXX`.
- Import only accepts files made by this app (strict attribute sets); otherwise errors foreign, changed, newer, too-big. Limits 256 MiB, 2,000,000 XML nodes. `xml.ts` is a small strict XML parser (no entities beyond the five, no DTD).
- Export area: whole canvas, content bounds (`contentArea`) or selection; background canvas or transparent (SCR-12).

## IO-04 CSV (`transfer/csvExport.ts`, `domain/delimited.ts`)

- Mapping CSV: headers + "Status" + "Elements"; status words Missing, Bound, Conflict; elements = holder names joined by ";". File `STEM-names.csv`, type `text/csv;charset=utf-8`, BOM + CRLF + formula guard.
- `namesCsv`: one "name" column (list export).

## IO-05 Sheet ingest (`transfer/ingest/`)

- Accepts `.csv .tsv .txt .xlsx .xls` (or no extension), ≤ 20 MiB. Runs in a module Web Worker (`ingest.worker.ts`), falls back to the main thread.
- Zip or OLE magic → SheetJS (`xlsx`, dynamic import) with dense, text cells, no formulas or styles; every non-empty sheet becomes a sheet. Else text: BOM sniff (UTF-8, UTF-16LE/BE), strict UTF-8, fallback Windows-1252 (`fallback: true`), delimiter detect, `readTable` with rows ≤ 1,000,001 and columns ≤ 50.
- Outcomes: ok {table} | failed {too-big, type, unreadable, empty}.

## IO-06 Image files (`transfer/imageHeader.ts`)

- Types: png, jpeg, gif, webp (VP8, VP8L, VP8X), svg. Header sniff reads width and height; SVG falls back to viewBox, then 300×150. Pixel limit 268,435,456.

## IO-07 Starry Night demo file (`demos/starryNight.ts`, `demos/starry-night.bin`)

- Gzip of: `"MPDS"` magic, u8 version 1, u8 cell, u8 r, g, b (background), u16 width, u16 height, u32 marks; then per cell 3 color planes; per mark a head byte (layer = head >> 3, knots = head & 7), radius byte (/8), 3 color planes, u16 x (/2), u16 y (/2); then i8 dx and dy deltas (/2) for each knot step.
- Builds rect cells `base_rR_cC` (with 0.6 seam overlap), circle dabs `dab_lL_N` (1 knot), smooth open path strokes `stroke_lL_N`. Canvas = width × height in the background color.
- Generated by `scripts/starry-night/paint.py` (not user-facing).

## PER-13 Zip writer and reader (`transfer/zip.ts`)

- Writer: local headers (version 20, flag 0x0800 UTF-8, dos time 0x21), deflate via `CompressionStream("deflate-raw")`, CRC-32, central directory, end record. No zip64 (errors too-big / too-many above limits).
- Reader: finds the end record, rejects zip64, encryption, methods other than 0 and 8, duplicates, bad CRC, truncation; enforces `ZipLimits`; inflates with `DecompressionStream`.
