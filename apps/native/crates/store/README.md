# mappd-store

Native storage for the mappd desktop app. It replaces the web app's IndexedDB store (`apps/web/src/persistence`) with SQLite and image files in the app data folder.

The crate treats the document as opaque records. The model decides what a record holds and how it encodes it. The store keeps the behavior the user sees: what it saves, when, what survives a crash, the error texts and the project list.

## Folder layout

```
<root>/
  mappd.sqlite3        projects, records, assets, blob index, cameras, workspace
  mappd.sqlite3-wal    SQLite write-ahead log
  blobs/<sha256-hex>   image bytes, one file per blob
```

- `paths::default_root()` gives the per-user folder: `%LOCALAPPDATA%\mappd\data` on Windows (`directories` crate, local data dir). Rune's `AppDirs::data` is the long-term choice (rune.md G2). This crate cannot depend on rune yet, so the scaffold may swap the helper.
- `Store::open(root)` creates the folder and the schema.

## Schema

| Table | Key | Columns |
| --- | --- | --- |
| `projects` | `id` | `epoch`, `seq`, `name`, `saved_at` (ms), `count`, `meta` (opaque bytes) |
| `records` | `(project, kind, id)` | `data` (opaque bytes) |
| `assets` | `(project, hash)` | blob hashes the saved project uses, in model order |
| `blobs` | `hash` | `type` (mime), `size`, `at` (ms, last put) |
| `cameras` | `project` | `x`, `y`, `zoom` |
| `workspace` | `key` | `value`: `project` = last project, `demo:starry-night` = demo project |

- `records`, `assets` and `cameras` cascade on project delete.
- Pragmas: `journal_mode=WAL`, `synchronous=NORMAL`, `foreign_keys=ON`, busy timeout 6000 ms (the web gives up after 20 reads 300 ms apart).
- No migrations. The schema is new.

## What the model supplies

- Record kinds: `RecordKind::new(u16)` constants, for example elements, payloads and grid blocks. The store does not read them.
- Record ids: strings, unique within a kind.
- Encoding: bytes per record. The web page and payload codec (PER-05, PER-06) is one option. Records may be any size, but small records keep saves small.
- `Meta`: `name`, `count` (shape count for the list), `assets` (blob hashes in use) and `data` (canvas, grid headers, view, as opaque bytes).
- `Source`: the live document. `record(key)` returns the current bytes, or `None` when the record is gone. `meta()` returns the current meta.
- Dirty marks: call `Project::mark`, `mark_many` or `mark_meta` on each commit. Mark meta on the same events as the web `Dirty.mark`: canvas or name change, adds or removes, image changes, grid changes. Mark meta before close or flush when the camera moved since the last save.

## API

| Call | Result | Web counterpart |
| --- | --- | --- |
| `Store::open(root)`, `open_with_clock(root, wall)` | `Store` | `Database.layer` |
| `create(&NewProject)` | `Project`, remembered as last | `create` |
| `open_project(&id)` | `Some(Loaded)` or `None` when removed; claims the next epoch | `open` |
| `save(&mut project, &source)` | `Ok(None)` when clean or fenced, `Ok(Some(Saved))`, `Err(SaveProblem)` | `save` |
| `autosave(&mut project, &source, now, gesture)` | `None` when not due | scheduler `tick` |
| `flush(&mut project, &source)` | seq or `SaveProblem` | `flush` (Mod+S) |
| `close(project, &source)` | `Err(Kept)` with `Unsaved` keeps the project | `close` |
| `replace(current, &source, &NewProject)` | new `Project`; `Kept` with `Unsaved` or `NotCreated` | `close` + `create` + reopen |
| `duplicate(current, &source)` | `Loaded` copy named `NAME copy` | workspace `copy` |
| `list()` | `ProjectSummary` list, newest `saved_at` first | `list` + dialog sort |
| `rename(&id, name)` | `false` when missing; keeps `saved_at` | `rename` |
| `delete(&id)` | removes records, assets, camera | `remove` |
| `untitled_name()` | `Untitled`, `Untitled 2`, ... | `untitledName` |
| `last_project()`, `resume(preferred)` | preferred or last, else newest, else `None` (make a blank) | workspace `resume` |
| `install_demo(Demo::StarryNight, load)` | saved demo, else `load()` and create; `LoadFailed(e)` | workspace `starryNight` |
| `camera(&id)`, `set_camera(&id, View)` | per project view | `cameraStore` |
| `put_blob(bytes, mime)`, `get_blob(&hash)`, `collect_blobs(&live)` | sha-256 keyed blobs | `putBlob`, `getBlob`, `collect` |

- `Saved { seq, written, removed }`: one transaction per save, `seq` rises by one.
- `Project`: `id`, `seq`, `role` (`Owner` or `Fenced`), `is_dirty`, `due`.
- Errors: `StorageError { problem, detail }`. `Problem::text()` and `SaveProblem::text()` give the web texts (TXT-03, FLW-09). `SAVED_TEXT` is "Saved.".

## Timing

| Constant | Value | Meaning |
| --- | --- | --- |
| `SAVE_IDLE` | 300 ms | save after this much quiet since the last edit |
| `SAVE_MAX_DELAY` | 2000 ms | save at the latest this long after the oldest unsaved edit |
| `SAVE_TICK` | 100 ms | how often the app calls `autosave` |
| `BLOB_GRACE` | 600,000 ms | unused blobs live this long after their last put |

- `autosave` skips a save while a gesture runs (`Gesture::Active`).
- A failed save keeps the dirty marks, so the next tick tries again, as in the web app.
- `saved_at` moves only when meta is saved, as in the web app. A plain move does not reorder the list.

## Crash safety

- Each save, create, open and delete is one SQLite transaction. A crash mid-save leaves the last finished save.
- WAL with `synchronous=NORMAL` keeps finished saves through an app crash. A power cut may drop the last save.
- Blob files go to a temp name, then `fsync`, then rename. `collect_blobs` also removes stray files older than the grace.
- Fencing: `open_project` raises the project epoch. A `Project` with an old epoch gets `SaveProblem::Fenced` and turns read only.

## Web module to Rust module

| Web (`apps/web/src/persistence`) | Rust (`src`) |
| --- | --- |
| `service.ts` | `store.rs` |
| `saves.ts` (`Dirty`, `saveTiming`, `writeTarget`) | `project.rs` (marks, timing), `store.rs` (write) |
| `scheduler.ts` | `store.rs` (`save`, `autosave`, `flush`, `close`) |
| `reads.ts` (`readSnapshot`, `StorageError`) | `store.rs` (`open_project`), `error.rs` |
| `blobs.ts` | `blobs.rs` |
| `catalog.ts` | `catalog.rs` |
| `workspace.ts` | `workspace.rs`, `catalog.rs` (`untitled_name`) |
| `install.ts` | the app; `Problem::InstallRejected` holds its text |
| `takeover.ts` (`randomId`) | `ids.rs` |
| `format/records.ts` | the schema in `store.rs` |
| `format/codec.ts`, `format/locator.ts` | the model |
| `ownership.ts`, `follow.ts`, `follower.ts`, `takeover.ts`, `state.ts`, `page.ts` | not ported (PER-07..09) |
| `camera/cameraStore.ts` | `workspace.rs` (`camera`, `set_camera`) |

## Differences from the web store

- No page packing, change-log slots or compaction. SQLite rewrites each record in place, so the idle compaction pass has nothing to do.
- No save rounds on close. A save holds `&mut Project`, so no edit can land during the save. One flush is enough.
- Saves run on the caller's thread. A 64-record save of a 2 MB document takes about 2 ms; a full 2 MB create about 110 ms in release.
