# mappd-workspace

`mappd-workspace` picks, opens, installs and saves projects. It ports web `persistence/workspace.ts`, `persistence/install.ts` and the save loop of `persistence/service.ts` and `persistence/scheduler.ts`, and the load notice text from `ui/text.ts`.

## Modules

| Module | Owns | Web |
| --- | --- | --- |
| `codec` | The record layout of a document in the store: one record per element (order key, newline, shape JSON from `encode_shape`), grid rows in blocks of 256, and a meta head with the canvas and grid headers. `decode` reads it back and normalizes the grid. | `persistence/format/*` |
| `workspace` | `pick(store, current, Fresh, project, picks)`: blank, demo, copy, Starry Night or resume. `adopt` stores an opened project file with its images and camera. | `workspace.ts` `makeWorkspace`, `adoptProject` |
| `install` | `Install`: prepare, step and install a document into an `Engine`, up to 4 tries, then move the camera. | `install.ts` `prepareLoad`, `install` |
| `session` | `Session`: the app's store. It opens the store on a thread, boots, opens, creates and copies projects, lists, renames and deletes them, and runs the save loop. The API is poll based and uses no rune types. | `service.ts`, `scheduler.ts` |
| `notice` | The repair, name and grid notice text. Counts use `mappd_model::text::grouped`. | `ui/text.ts` |

## Picks

- Blank: the next free `Untitled`, `Untitled 2`, and so on, from the store catalog.
- Demo: `Demo 50,000`, 50,000 shapes on a 10,000 by 10,000 canvas, seeded by the clock in ms modulo 1000.
- Copy: the store copies the saved project as `<name> copy`.
- Starry Night: reopen the saved demo project, or build it from `starry-night.bin`. When the build fails, resume the last project and add `DEMO_FAILED_TEXT`.
- None: resume the given project, else the last one, else the newest, else a new blank project.

Fresh picks return no view, so the app shows the home view.

## Session

All calls run on the UI thread. Store work runs on the store worker thread.

| Call | What it does |
| --- | --- |
| `Session::start(root, starry)` | Opens the store at `root` on a thread. `from_store(store, starry)` takes an open store. `starry` is the Starry Night demo bytes. |
| `boot`, `open(id)`, `new_project(Fresh)`, `reopen_after_delete` | Start a pick. The open project closes first, with its last edits. One pick runs at a time. |
| `adopt(engine, now, parsed)` | Opens a parsed project file as a new stored project, with its images and camera, and reports through `poll` like a pick. When an image fails to store, the open project closes and the pick reports `Failed`, or `Kept` when that close fails. |
| `blob(hash)`, `has_blob(hash)` | Wait for the store and read an image by its hash, for save and open. A bad hash gives `None`. |
| `poll(engine, now)` | `OpenEvent::Opened(OpenedProject { project, document, view, notice })`, `Failed(error)`, or `Kept(error)` when the open project stays. |
| `opened(engine)` | Call after the app installs the document. Saves bind to the engine generation from then on. |
| `tick(engine, now, gesture)` | Runs the save loop: `SaveEvent::Saved`, `Failed(problem)` or `NotOwner`. |
| `flush(engine, now)` | Mod+S: `FlushStart::Clean`, `Writing`, `NotOwner` or `Closed`. |
| `close(engine, now)` | At exit: waits for a running write, then writes the last edits and closes the project. |
| `projects()`, `refresh_projects()` | The project list, kept current after each open, save, rename and delete. |
| `rename(id, name)`, `delete(id)` | Wait for the store. Deleting the open project drops it without a save. |
| `open_id()`, `is_busy()`, `is_saving()`, `is_dirty()`, `store_problem()` | State reads. |

How saves find the changes:

- The engine contract has no change list. The session reads `engine.stamp()` each tick. A new revision or a camera move marks the meta, which starts the store's save timer (`SAVE_IDLE` 300 ms, `SAVE_MAX_DELAY` 2 s).
- The session keeps a mirror: its own copy of the saved document with an id index.
- When a save is due, it asks `engine.edited_since(revision)` for the element ids changed since the mirror's revision. It reads only those elements with `engine.element(id)`, updates the mirror and marks the ones that differ. Name and canvas come from `engine.doc()`. A grid change takes one `engine.snapshot()` for the grid.
- When the engine has no log for that revision (`None`), the session takes `engine.snapshot()` and compares the whole document once.
- After each open, `opened` compares the mirror with one snapshot, so a repaired or swapped document still gets saved.
- The store freezes the batch from the mirror and writes it.
- Renaming the open project in the store does not rename the document. The app also dispatches `RenameProject`, or the next save writes the old name back.
- No tab ownership and no locks: the app runs as one instance (A-18 is deferred).
- Cameras stay with the app prefs. The session does not use the `cameras` table.

## Tests

`tests/all`: notice text, installs against `mappd-fake-engine`, picks against a store in a temp folder, and the session: boot, the save loop, close, flush, new and open, adopt with images, rename and delete, and a store that cannot open.
