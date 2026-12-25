# mappd-store

Native storage for the mappd desktop app. It replaces the web app's IndexedDB store (`apps/web/src/persistence`) with SQLite and image files in the app data folder.

The crate treats the document as opaque records. The model decides what a record holds and how it encodes it. The store keeps the behavior the user sees: what it saves, when, what survives a crash, the error texts and the project list.

## Folder layout

```
<root>/
  mappd.lock           held for the life of a Store; a second process gets Problem::InUse
  mappd.sqlite3        projects, records, assets, blob index, cameras, workspace
  mappd.sqlite3-wal    SQLite write-ahead log
  blobs/<sha256-hex>   image bytes, one file per blob
```

- `paths::default_root()` gives the per-user folder: `%LOCALAPPDATA%\mappd\data` on Windows (`directories` crate, local data dir). Rune's `AppDirs::data` is the long-term choice (rune.md G2). This crate cannot depend on rune yet, so the scaffold may swap the helper.
- `Store::open(root)` creates the folder, takes the lock and creates the schema.
- On Windows the crate links the prebuilt `sqlite3.dll` from `SQLITE3_LIB_DIR` (`E:\dev\sqlite`), and `build.rs` copies it next to the exes. Other systems compile SQLite through `bundled`.
- The app runs as one instance (rune `single_instance`). The lock file stops a second process from writing the same folder.

## Schema

| Table | Key | Columns |
| --- | --- | --- |
| `projects` | `id` | `epoch`, `seq`, `name`, `saved_at` (ms), `count`, `view_x`, `view_y`, `view_zoom`, `meta` (opaque bytes) |
| `records` | `(project, kind, id)` | `data` (opaque bytes) |
| `assets` | `(project, hash)` | blob hashes the saved project uses, in model order |
| `blobs` | `hash` | `type` (mime), `size`, `at` (ms, last put) |
| `cameras` | `project` | `x`, `y`, `zoom` |
| `workspace` | `key` | `value`: `project` = last project, `demo:starry-night` = demo project |

- `records`, `assets` and `cameras` cascade on project delete.
- Pragmas: `journal_mode=WAL`, `synchronous=NORMAL`, `foreign_keys=ON`, busy timeout 6000 ms (the web gives up after 20 reads 300 ms apart).
- `PRAGMA user_version` holds the schema version, `SCHEMA_VERSION` (1). `Store::open` brings an older database up to date in one transaction:
  - Version 0 lacks `view_x`, `view_y` and `view_zoom`. The step adds them and fills them from `cameras`, or `0, 0, 1` when a project has no camera row.
  - A database with a newer version fails with `Problem::Io`.
- Any failure to open the database, run the pragmas or bring the schema up to date gives `Problem::Io`, as the web maps every failed open to `io`. Later reads and writes keep their own problem.

## What the model supplies

- Record kinds: `RecordKind::new(u16)` constants, for example elements, payloads and grid blocks. The store does not read them.
- Record ids: strings, unique within a kind.
- Encoding: bytes per record. The web page and payload codec (PER-05, PER-06) is one option.
- `Meta`: `name`, `count` (shape count for the list), `assets` (blob hashes in use), `view` (camera at save time) and `data` (canvas, grid headers, as opaque bytes).
- `Source`: the live document. `record(key)` returns the current bytes, or `None` when the record is gone. `meta()` returns the current meta.
- `decode(&Contents) -> Result<T, Corrupt>`: builds the model document from stored contents. It runs on the store thread, so `T` must be `Send`. A `Corrupt` result skips the project, as the web `corrupt` outcome does.
- `blank(name) -> Contents`: a new empty project, for `resume` when nothing opens.
- Dirty marks: call `Project::mark`, `mark_many` or `mark_meta` on each commit. Mark meta on the same events as the web `Dirty.mark`: canvas or name change, adds or removes, image changes, grid changes. Pass the current camera to `flush` and `closing`; the crate marks meta when it moved since the last save.

## Threads

A save has three steps.

1. `Project::freeze(&source)` on the UI thread copies the dirty records into an owned `Batch`. A 64-record freeze of a 2 MB document takes about 20 µs.
2. `Store::write(batch)` on the store thread writes the batch in one transaction and returns `Written`.
3. `Project::settle(written)` on the UI thread clears the marks the batch covered. Marks made after the freeze stay dirty, as in the web `Dirty.ack`.

`worker::Worker::spawn(store)` runs the store on its own thread. `worker.write(batch)` and `worker.run(|store| ...)` return a `Pending<R>`. Poll it with `try_take` each tick, or block with `wait`. Jobs run in the order sent.

## API

| Call | Result | Web counterpart |
| --- | --- | --- |
| `Store::open(root)`, `open_with_clock(root, wall)` | `Store`; `InUse` when another process holds the folder | `Database.layer` |
| `Project::due(now, gesture)` | time to save; false while a write runs or a gesture runs | scheduler `tick` |
| `Project::freeze(&source)` | `Some(Batch)`, or `None` when clean or fenced | `save` |
| `Project::flush(&source, view, now)` | `Clean(seq)`, `Write(Batch)` or `NotOwner` | `flush` (Mod+S) |
| `Store::write(batch)` then `Project::settle(written)` | `Saved { seq, written, removed }` or `SaveProblem` | `writeOnce` |
| `Project::closing(source, view, now)` | `Closing`: the project plus its last batch | `closeNow` |
| `close(closing)` | `Err(Kept)` with `Unsaved` or `Fenced` keeps the project | `close` |
| `open_project(current, &id, decode)` | `Open::Opened`, `Removed` or `Corrupt`; claims and remembers only after a good decode | `open` |
| `create(current, contents, decode)` | `Opened`; `Kept` with `NotCreated` when a current project stays open | `create` |
| `duplicate(closing, decode)` | `Opened` copy named `NAME copy` | workspace `copy` |
| `resume(current, preferred, decode, blank)` | preferred or last, else newest, else a new blank `Untitled N`; skips corrupt and removed | workspace `resume` |
| `install_demo(current, Demo::StarryNight, load, decode, blank)` | `Installed { opened, failed }`; on a load failure it resumes and returns the error | workspace `starryNight` |
| `list()` | `ProjectSummary` list, newest `saved_at` first | `list` + dialog sort |
| `rename(&id, name)` | `false` when missing; keeps `saved_at` | `rename` |
| `delete(&id)` | removes records, assets, camera | `remove` |
| `untitled_name()`, `last_project()` | | `untitledName`, `mappd:project` |
| `camera(&id)`, `set_camera(&id, View)` | per project view | `cameraStore` |
| `put_blob(bytes, mime)`, `get_blob(&hash)`, `collect_blobs(&live)` | sha-256 keyed blobs | `putBlob`, `getBlob`, `collect` |

- Every switch (`open_project`, `create`, `resume`, `install_demo`, `duplicate`) takes the open project as `Option<Closing>` or `Closing` and saves it first. A failed save returns `SwitchError::Kept` with the project. A later open failure returns `SwitchError::Lost`, as in the web app.
- Errors: `StorageError { problem, detail }`. `Problem::text()` and `SaveProblem::text()` give the web texts (TXT-03, FLW-09). `SAVED_TEXT` is "Saved.". `DEMO_FAILED_TEXT` is "Could not load the Starry Night demo.".
- `Problem::InUse` has no web text. Its text, "mappd is open in another window. Close it to continue.", names the product as the web boot toast does.

## Timing

| Constant | Value | Meaning |
| --- | --- | --- |
| `SAVE_IDLE` | 300 ms | save after this much quiet since the last edit |
| `SAVE_MAX_DELAY` | 2000 ms | save at the latest this long after the oldest unsaved edit |
| `SAVE_TICK` | 100 ms | how often the app checks `due` and polls pending writes |
| `BLOB_GRACE` | 600,000 ms | unused blobs and stray files live this long, by the store clock |

- A failed save keeps the dirty marks, so the next tick tries again, as in the web app.
- `saved_at` moves only when meta is saved. A plain move does not reorder the list.

## Crash safety

- Each write, create, open and delete is one SQLite transaction. A crash mid-write leaves the last finished save.
- WAL with `synchronous=NORMAL` keeps finished saves through an app crash. A power cut may drop the last save.
- Blob files go to a temp name, then `fsync`, then rename. `collect_blobs` also removes stray files older than the grace.
- Fencing: `open_project` raises the project epoch. A `Project` with an old epoch gets `SaveProblem::Fenced` and turns read only. Closing it with unsaved edits returns `Kept` with `Problem::Fenced`.

## Web module to Rust module

| Web (`apps/web/src/persistence`) | Rust (`src`) |
| --- | --- |
| `service.ts` | `store.rs`, `worker.rs` |
| `saves.ts` (`Dirty`, `saveTiming`, `writeTarget`) | `project.rs` (marks, timing, freeze, settle), `store.rs` (write) |
| `scheduler.ts` | `project.rs` (`due`, `flush`, `closing`), `store.rs` (`close`) |
| `reads.ts` (`readSnapshot`, `StorageError`) | `store.rs` (`open_project`), `error.rs` |
| `blobs.ts` | `blobs.rs` |
| `catalog.ts` | `catalog.rs` |
| `workspace.ts` | `workspace.rs`, `catalog.rs` (`untitled_name`) |
| `install.ts` | the model's `decode`; `Problem::InstallRejected` when new contents fail it |
| `takeover.ts` (`randomId`) | `ids.rs` |
| `format/records.ts` | the schema in `store.rs` |
| `format/codec.ts`, `format/locator.ts` | the model |
| `ownership.ts`, `follow.ts`, `follower.ts`, `takeover.ts`, `state.ts`, `page.ts` | not ported (PER-07..09); `mappd.lock` stands in for one owner |
| `camera/cameraStore.ts` | `workspace.rs` (`camera`, `set_camera`) |

## Differences from the web store

- No page packing, change-log slots or compaction. SQLite rewrites each record in place, so the idle compaction pass has nothing to do.
- No trickle steps. The write runs on the store thread, so the UI thread only pays for the freeze.
- No save rounds on close. `closing` takes the project by value, so no edit can land after the last freeze.
