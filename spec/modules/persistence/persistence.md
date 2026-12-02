# Persistence

This module saves and loads projects in IndexedDB. It holds the save queue and the read side of the project store. A save must never cost a frame, and a 50k save must finish in about a second.

## Files

Paths are under `src/persistence`.

| File | Holds |
| --- | --- |
| `service.ts` | `Persistence`, its client type, and the wiring: open, create, close, delete, page events, hints and the tick |
| `state.ts` | `TabState`, the one state value the flows share: the open project, the closed flag, the save flag, the follow run, the poll time, the takeover ticket and the last status sent. Also `OpenProject`, the status types and the role moves |
| `install.ts` | Sliced engine installs and the task yield |
| `scheduler.ts` | Writes, saves, flushes, compaction and the tick that picks one |
| `follower.ts` | The follow run: catch up, patch or reload |
| `takeover.ts` | Takeover, handoff and the head claim |
| `catalog.ts` | Project list, rename and delete |
| `page.ts` | Page lifecycle events, as listeners held by the layer scope |
| `workspace.ts` | The project to open at start, the Starry Night demo project, the demo flag in the link, and new project names |
| `format/records.ts` | Stores, records, keys and limits |
| `format/codec.ts` | Element pages and payload pages as bytes |
| `format/locator.ts` | Where each element and payload lives |
| `saves.ts` | Dirty marks, the save freeze, the writer, compaction |
| `reads.ts` | Snapshots, transactions and `StorageError` |
| `follow.ts` | The follower base, change reads and patch plans |
| `ownership.ts` | Web Locks for the owner tab |
| `blobs.ts` | Image blobs and their collector |

## Records

| Record | Key | Holds |
| --- | --- | --- |
| Head | `project` | Incarnation, epoch, seq |
| Meta | `project` | Name, canvas, grid header, saved camera |
| Element page | `[project, incarnation, page]` | Up to 64 elements as one binary buffer, ≤ 64 KiB |
| Payload page | `[project, incarnation, payloadPage]` | Path chunks and long text, ≤ 64 KiB, with an entry list |
| Log slot | `[project, incarnation, seq % 256]` | Page keys, payload pages, removed ids, or a reload marker |
| Grid block | `[project, incarnation, block]` | Grid rows |
| Blob | `hash` | Image bytes |

## A save

```mermaid
sequenceDiagram
  participant E as Engine
  participant D as Dirty marks
  participant P as PersistenceController
  participant S as IndexedDB
  E->>D: onCommit → mark pages, O(changed)
  Note over P: 300 ms idle or 2 s max, never during a gesture
  P->>D: freeze: copy the element refs of each dirty page
  P->>S: one readwrite transaction, fed in 1 ms slices
  S-->>P: complete
  P->>D: ack the frozen generation, carry marks across splits
  P->>P: post saved hint
```

## A load

```mermaid
flowchart TD
  H[head, meta, camera, grid in one transaction] --> R[pages by key range, ≤ 256 KiB per transaction]
  R --> V[full decoder: offsets, tags, finite numbers, ids, refs, versions]
  V -->|corrupt| X[reject the whole snapshot]
  V --> B{bridge since head}
  B -->|gap| Q[wait 300 ms quiet, start again]
  B -->|keys| O[overlay changed pages]
  O --> P[prepare in slices, worker builds the tree]
  P --> I[install: one swap]
```

## Rules

1. An element page holds at most 64 elements and 64 KiB, framing included. It is one binary buffer: format, version, count, offset table, ids, tagged fields, numbers as finite Float64, and strings as length-prefixed UTF-16. A page string table holds repeated colours and fonts. Byte order is little endian.
2. Page ids stay stable and never repeat. They do not depend on paint order or geometry. A new element goes into the open page. A split logs both pages.
3. The locator keeps id → page and payload → page in memory. Load builds it, and readers keep their own.
4. Element pages never hold path data. Payload pages hold sealed path chunks of up to 16 KiB, keyed `(element, chunk, version)`. Text over 1 KiB goes there too.
5. A header refers to a payload by `(element, chunk, version)`, never by page and offset. So compaction never rewrites headers.
6. A header-only edit writes 3 records: page, slot, head. A path edit usually writes 4: page, payload page, slot, head.
7. At save start, one sync step freezes the target. It copies the element refs of each dirty page, plus emptied pages, removed ids, payload versions, meta, grid and the dirty generation. Est. ~0.3 ms per 50k.
8. Commit and undo add only O(changed) dirty marks. They never encode, copy or clone. A slot move marks each member id.
    - The freeze reads each member with `document.placed`. It gets the stored element and the current anchor, and builds no element. A drifted element keeps drifting after the save.
    - Each frozen page holds its members and an anchor array. `encodePage` writes each anchor from that array.
9. A save writes every referenced chunk that has no stored copy. This covers an undo after compaction.
10. A save is one readwrite transaction, fed in slices from request callbacks. Each slice checks the time after each page and stops after 1 ms. It checks epoch and incarnation inside the transaction. A crash keeps the old head. A fenced save makes the tab a follower that reloads from disk, so its unsaved edits never mix with the new owner's pages.
11. A save acks only the frozen dirty generation. A later edit stays dirty. When a split moves an element, its newer dirty mark moves to the new page.
12. Compaction runs as its own maintenance save, only in owner quiet with no pending flush. It takes at most 2 payload pages under 50% live and copies their live entries into one new page, if they fit with framing. Then it deletes the old pages.
13. A maintenance save moves seq and writes a slot that lists the new and deleted payload pages. Its writes stay out of edit write counts.
14. A load reads head, meta, camera and grid in one transaction. The grid passes through `normalizeGrid`, and its notes join the open toast. Then it reads pages by key range, at most 256 KiB and 1000 records per transaction.
15. The decoder checks every field. A corrupt page rejects the whole snapshot. Nothing gets dropped without a notice.
16. A read ends with a bridge. It overlays every key listed since its start, or returns a gap. A gap waits for 300 ms of owner quiet, then starts again.
17. A payload page that vanished during a read is a location mismatch, not a delete. The reader stages the bridge pages, rebuilds its locator, and resolves every ref before install.
18. Version ids never repeat across delete, re-add, undo and takeover.
19. First paint means coherent content at the saved camera. A head-tagged overview may show early, but it does not count.
20. A v1 or object-page project upgrades under the project lock, with a marker. The new format goes live only when complete.
21. Each element starts with a type byte and a flag byte. Bits 0 to 3 hold locked, shown, bindable and closed. Bit 4 means the shape has an angle: one Float64 in degrees follows the element's last field. Only rect, text and image may set it. A shape without an angle sets no bit and adds no bytes, so old documents keep their size. The reader rejects any other bit, bit 4 on a circle or a path, and an angle that is not finite. It normalizes the angle and drops 0. The size bound adds 9 bytes for a turned shape.

## Path payloads

`format/codec.ts` writes each path chunk as one payload entry. `src/domain/path/path.ts` owns the record layout.

| Bytes | Holds |
| --- | --- |
| 4 | Record count |
| 4 | Flags. Bit 0 means a meta byte follows each record's tag |
| count × 48 | Six Float64 coordinates per record |
| count × 1 | Tags: 0 M, 1 L, 2 C, 3 Q, 4 Z |
| count × 1 | Meta bytes, only when flag bit 0 is set |

The meta byte holds the point mode and the seam alias:

| Bits | Meaning |
| --- | --- |
| 0–1 | Mode: 0 unset (reads as Corner), 1 Corner, 2 Smooth, 3 Symmetric |
| 2 | Alias: this end point is the contour start, and a Z follows at once |
| 3–7 | Reserved, always 0 |

1. A save always writes flag bit 0 and 50 bytes per record. A chunk then holds up to 327 records.
2. A legacy payload has flags 0 and 49 bytes per record. It loads with every mode unset, so each point reads as Corner and the ends stay apart. Open writes nothing back.
3. The decoder rejects the whole snapshot on any other flag bit, a wrong byte count, a reserved meta bit, meta on a Z, a bad alias, or bad contour grammar in new-format data.
4. An alias record has no mode bits, ends on the contour start exactly, and comes just before its Z.
5. Load, follow and paste run one mode repair. A mode that its geometry breaks drops to Smooth or Corner, with fresh chunk versions. The app shows one notice, such as "Fixed 3 point types that did not match their handles".
6. Open never saves a repair on its own. The repaired ids wait in the dirty marks' repair set. The next real save writes their payloads and page refs together.
7. The database is version 3. Version 3 adds no store; it fences out builds that cannot read bit 4 of the element flags. An old tab that holds an older version gets `versionchange`. It flushes its pending work as owner, releases its lock, turns read-only and closes. The new tab shows "An older tab of this app holds the storage" while it waits, then opens once.

## Costs

All values are estimates until B4 and B5 run.

| 50k case | Before | Planned |
| --- | --- | --- |
| Full save | 6.8–10 s | 0.4–1 s |
| Move of 50k (header pages only) | 6.8–10 s | 0.2–0.6 s, 782 pages of ~10 KB |
| Load read and decode | 1.78 s read | 0.2–0.6 s |
| First paint | 2.0–2.36 s | 0.45–1.4 s |
| Reader patch of a 50k move | 3.1 s | ≤ 1 s to installed |
| Owner save with a reader | +0.9 s or more | ≤ 50 ms over no readers |

## Owners

| Owner | Holds |
| --- | --- |
| Project spec | Heads, slots, bridge use, catch-up, takeover, hints |
| Engine spec | `onCommit`, `prepare`, `install`, `PathData` |
| Stage spec | Mirror reset from page buffers |

## Tests

| Test | Gate |
| --- | --- |
| B4 save and load | 50k full save ≤ 1 s, 50k move ≤ 0.6 s, main ≤ 150 ms in ≤ 2 ms slices, first paint ≤ 1.5 s. Lone surrogates, 32 MiB path, splits, compaction, corrupt pages, crash mid-save. Undo, delete and split after the freeze |
| B5 readers and owner | 0, 1 and 3 readers, ≥ 30 saves each. Owner p95 within 50 ms of no readers. Queue time and active time apart. Compaction during a reader's read. Prepared install ≤ 2 ms swap |
| Write counts | Header-only edit 3 records. Path edit 4. Maintenance apart |

## Build notes

The code in `src/persistence` follows this spec with the changes below.

| Spec | Build |
| --- | --- |
| Status | `status()` returns one `tab` union: `none`, `closed`, `owner`, `handing-off`, `taking-over`, `follower` with `moved` and `behind`, or `removed`. The last save result lives on the open project. `onStatus` tells each watcher when the status changes, so views do not poll |
| Errors | `StorageError` carries a `reason` from a closed list (`io`, `busy`, `corrupt`, `install-rejected`, `not-owner`, `fenced`, `unsaved`) and a `detail`. `flush` fails with `closed`, `not-owner`, `fenced` or `io`. A takeover fails with `removed`, `handoff-failed`, `corrupt`, `busy`, `closed` or `storage`. `src/ui/text.ts` turns each reason into text |
| Save result lists splits | Splits happen at the freeze, so the result has none |
| Slot keys | Page and grid keys carry `deleted` |
| Head | Also stores `nextPage` and `nextPayloadPage` |
| Meta | Also holds assets, grid block count, `savedAt` and the shape `count`. An add or a remove marks the meta for the next save. Old records have no count, and the list shows none for them |
| Rename | `rename(project, name)` writes the meta name of a closed project. The open project renames through the engine. A tab that owns the project writes its own name on its next save |
| Owner and follower | A plain `navigator.locks` request with `ifAvailable` decides it. A rejected request opens read-only. With no Web Locks, the persistence layer fails with `LocksUnavailable`, and the App says "This page needs a secure (https) connection to save." |
| Create | The first save writes the head row in the same transaction as the pages. A failed first save fails `create`, frees the lock and leaves no project. When another project was open, `create` opens it again and fails with `not-created`. The App keeps that project and shows "Could not save the new project. The last one stays open." With no project to go back to, the engine turns read-only |
| Write errors | A failed request aborts the save transaction. The save reports `failed` and the old head stays |
| Close | A failed save on close fails `close` with `unsaved`. The project stays open with its lock and its dirty marks. Open, create and copy close first, so they fail the same way. The App then keeps the project and shows "Could not save this project. It stays open." Delete of the open project skips the save and only frees the lock |
| Read retries | A snapshot read tries at most 20 times, with 300 ms of quiet before each retry, then fails with `busy` |
| Load read | Payload pages and element pages read in parallel transactions |
| Prepare slices | Each 4 ms slice yields through `scheduler.yield`, or a MessageChannel when that is missing |
| Repair set | `DirtyMarks.markRepairs` holds repaired ids. `freeze` folds them into the dirty ids at the current generation |

## Measured

`pnpm gates` measures these in headless Chromium on 2 cores with a software canvas. The 50k project uses `makeTurnedElements(50000, 7)`, which holds open and closed curved paths, turned rects, texts and images.

| Case | Gate | Measured |
| --- | --- | --- |
| Create, install and full save | ≤ 1 s for the save | 0.75–0.78 s, install included |
| Move of 50k, header pages only | ≤ 0.6 s | 0.34–0.38 s, no long task |
| Load to first exact paint | ≤ 1.5 s | 1.35–1.45 s before rotation. On the current test machine it reads 1.4–1.7 s, and the commit before rotation reads 1.53 s there |
| Open alone: read, decode, prepare, install | — | 0.72–0.77 s, mode repair check included |

In fake-indexeddb under vitest, the 50k save and the load each take about 0.9 s.
