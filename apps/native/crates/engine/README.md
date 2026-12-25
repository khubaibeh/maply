# mappd-engine

`mappd-engine` holds the editor state for the native app. It owns the document, the edit and undo model, change flags, and the read views the UI draws from. It implements the `mappd_model::engine::Engine` trait, so the app can swap `mappd-fake-engine` for it.

## Architecture

The engine has one owner per fact:

| Module | Owns |
| --- | --- |
| `document` | The element store: elements by id, the paint order, arrival order, name, canvas and grid. It also owns the generation and revision counters. |
| `change` | The edit unit: `ChangeSet`, `ElementChange`, `GridChange` and `Swap`. A change set applies forward or backward. |
| `history` | Undo and redo stacks, coalescing, the byte cost model, eviction and image pins. |
| `session` | Selection, anchor and hover. It rebuilds the selection after each change set. |
| `access` | The mode table. It decides which kind of call each mode allows. |
| `projections` | Cached read views: `DocInfo`, `SelectionInfo`, row pages and search lists. |
| `stats` | Kind counts and the largest element size. It updates them with each change set. |
| `prepare` | Load and patch work that runs off the engine. `Prepare` is `Send`, so a worker thread can run it. |
| `commands` | The edit commands the engine dispatches itself. |
| `engine` | The `Engine` struct, the edit pipeline and the trait impl. |

### Edit pipeline

1. A command is a function `FnOnce(&Context) -> Result<Planned, EditError>`. It reads the document and the selection, and it returns a plan or `Unchanged`.
2. `Engine::run` checks the mode, then calls the command.
3. The engine passes the change set through the optional `Confine` hook.
4. `verify` rejects adds of ids that exist. It also rejects updates and removes whose `before` is not the stored `Arc`. That check catches stale plans.
5. The cost model measures the change set. A payload over 32 MB fails with `InvalidReason::Payload` before any write.
6. The document, the stats and the session apply the change set. The engine collects the changed slices.
7. History records the entry. It merges entries that share a coalesce key and evicts old entries past 200 entries or 64 MiB.
8. The engine marks the slices and pushes a `SceneChange` for the renderer.

### Change notice

The engine uses a pull model, not callbacks. Each call marks `Changes`, one flag per `Slice`. The UI calls `take_changes()` once per frame, and that call bumps `Versions`. The renderer calls `take_scene()` to get each commit, remote patch or load. A command gets a shared borrow of the document, so it cannot reach back into the engine.

### Load

`Engine::prepare` builds a `Prepare` from the current state. `Prepare::run` sorts and merges with no access to the engine. `Engine::install` swaps the result in. It refuses the result if the selection or the revision moved since `prepare`. The trait `load` runs all three steps on the calling thread.

## Plug-in seams

Later packages plug in here. None of them exist yet.

| Package | Seam |
| --- | --- |
| `crates/index` | `pick_at`, `pick_handle`, `pick_turn` and `query_rect` return nothing. Replace them with index lookups. `SelectionInfo.bounds` scans the members on each selection change. An index can cache element bounds there. |
| Selection and hit tests | `SelectIntent::Rect` and `SelectIntent::Key` leave the selection as it is. Add them in `Session::resolve`. |
| Edit operations | Move, place, resize, rotate, align, reorder, restack, duplicate, add, paste and canvas return `Unchanged`. Write each one as a command in `commands` and route it in `dispatch`. `Options.confine` takes the canvas clamp. Large moves need a bulk move field on `ChangeSet`, as the web has. |
| Names and grid | `Patch.name`, rename, fix names, keys, cell writes, rows and columns return `Unchanged`. `suggest_name`, `key_options`, `key_plan`, `grid_rows` and `binding` return empty values. `RowInfo.bind` is `RowBind::None`, and the issue counts are zero. `GridChange` and `apply_grid` already apply and undo grid edits. |
| Point editing | `points` returns the default. `select_points` and `hover_point` do nothing. The point actions return `Unchanged`. |
| Gestures | `start_gesture` checks the mode and returns an id. Move and commit do nothing. |
| Clipboard | `Copy` and `Cut` return `Unchanged`. |

The row filter ignores `issues_only` and `unbound_only` until names land.

## Contract status

Real:

- `mode`, `doc`, `selection`, `camera`, `rows`, `selected_row`, `grid` (headers and row count), `element`, `paint_order`, `hovered`
- `load`, `hover`, `move_camera`, `take_changes`, `versions`
- `dispatch` for `Undo`, `Redo`, `Select` (`Set`, `Add`, `Toggle`, `Range`, `Listed`, `Same`, `All`, `None`), `Patch` (style, flags, text and font size), `Toggle`, `Remove`, `RenameProject` and `Snap`

Still fake: everything in the seam table above.

## Web to Rust

| Web (`apps/web/src/engine`) | Rust |
| --- | --- |
| `access.ts` mode table | `access::Access::check` |
| `topics.ts` bit mask | `mappd_model::engine::{Changes, Slice}` |
| `publisher.ts` mark and flush | `Engine::mark`, `take_changes`, `take_scene` |
| `document.ts` `byId` and `order` | `document::Document` |
| JS `Map` insertion order | `Document::arrival`, an arrival number per slot |
| `history.ts` | `history::History` |
| `entryCost`, `historyLimits` | `history::{ENTRY_COST, ENTRY_LIMIT, BYTE_LIMIT, PAYLOAD_LIMIT}` |
| `session.ts` | `session::Session` |
| `steps.ts` `selectionFor` | `Session::resolve` |
| `prepare.ts` time-sliced steps | `prepare::Prepare::run` on any thread |
| `projections.ts` slices | `projections::Projections` and the trait reads |
| `projections.ts` cached search orders | `Projections::order` |
| `engine.ts` `run`, `undo`, `redo` | `Engine::run`, `Engine::undo`, `Engine::redo` |
| `engine.ts` `applyRemote` | `Engine::apply_remote` |
| `actions.ts` `applyAction` | `Contract::dispatch` |
| `edits.ts` `setFields`, `removeElements`, `setProjectName` | `commands::{set_fields, remove_selection, set_project_name}` |
| element objects | `Arc<mappd_model::doc::Element>` |
| reference equality on elements | `Arc::ptr_eq` |
| "busy during planning" error | The borrow checker blocks it. |

## Tests

- `tests/engine.rs` ports the in-scope cases of `engine.test.ts`.
- `tests/history.rs` ports `history.test.ts`. It checks the byte count against an independent count over 1,500 random steps.
- `tests/contract.rs` drives the trait with the sample project.
- `tests/starry.rs` loads the 200,000-element starry-night demo and times each read. Run `cargo test --release -p mappd-engine --test starry -- --nocapture` to see the numbers.
