# mappd-engine

`mappd-engine` holds the editor state for the native app. It owns the document, the edit and undo model, change flags, and the read views the UI draws from. It implements the `mappd_model::engine::Engine` trait, so the app can swap `mappd-fake-engine` for it.

## Architecture

The engine has one owner per fact:

| Module | Owns |
| --- | --- |
| `document` | The element store: elements by id, the paint order, arrival order, name, canvas and grid. It also owns the generation and revision counters. |
| `edited` | `EditLog`: the element ids and grid flag of each applied change set, by revision. `edited_since(revision)` reads it. It holds at most `LOG_LIMIT` (65,536) ids; past that it forgets the oldest revisions, and older asks get `None`. A new document clears it. |
| `change` | The edit unit: `ChangeSet`, `ElementChange`, `GridChange` and `Swap`. A change set applies forward or backward. |
| `history` | Undo and redo stacks, coalescing, the byte cost model, eviction and image pins. |
| `names` | The name index the document keeps: holders per name, bindable holders per key, grid rows and first row per key, row totals, bindable, unbound and flagged counts, a bind revision and a version. It keeps the counts current with each add, remove and grid change. Row status, row issues, element issues, bind status and the rowless test read from it. |
| `keys` | Key assignment: free keys, key ranking, the key plan and the grid row order. |
| `session` | Selection, anchor and hover. It rebuilds the selection after each change set. |
| `access` | The mode table. It decides which kind of call each mode allows. |
| `projections` | Cached read views: `DocInfo`, `SelectionInfo`, row pages and search lists. |
| `stats` | Kind counts and the largest element size. It updates them with each change set. |
| `prepare` | Load work that runs off the engine. `Prepare` is `Send`, so a worker thread can run it. |
| `commands` | The edit commands the engine dispatches itself. |
| `grid_edits` | Cell writes, pasted blocks, rows and columns, with the web grid limits. |
| `edits` | Move, place, resize, rotate, align, order, duplicate, add and canvas plans. Each plan ends with the canvas confine step. |
| `gesture` | Move, resize, rotate, marquee and style gestures, with snap targets, guides and the gesture slice. |
| `order` | Fractional order keys for the paint order. |
| `shape` | The bridge from model shapes to `mappd-geom` shapes for hit tests and bounds. |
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

The engine uses a pull model, not callbacks. Each call marks `Changes`, one flag per `Slice`. The UI calls `take_changes()` once per frame, and that call bumps `Versions`. The renderer calls `take_scene()` to get each commit or load. A command gets a shared borrow of the document, so it cannot reach back into the engine.

### Load

`Engine::prepare` builds a `Prepare` from a document and the current state. `Prepared::step` sorts and merges with no access to the engine. `Engine::install` swaps the result in. It refuses the result if the selection or the revision moved since `prepare`.

## Still fake

| Area | State |
| --- | --- |
| Moves | Each move writes one change per element. The web compact move for 2048 or more members is not ported. |
| Point editing | `points` returns the default. `select_points` and `hover_point` do nothing. The point actions return `Unchanged`. |
| Clipboard | `Copy`, `Cut` and `Paste` return `Unchanged`. |
| Load | `Prepared::step` does all its work in the first call and ignores the budget. |

## Contract status

Real:

- `mode`, `snap`, `doc`, `snapshot`, `selection`, `camera`, `rows`, `selected_row`, `grid`, `grid_rows`, `binding`, `key_holders`, `element`, `paint_order`, `hovered`, `gesture`
- `key_holders(key)` counts the bindable shapes named `key`. The mapping CSV writes the key once per holder, so this count is enough, and it leaves the names query alone.
- `doc` counts elements with a name error or a shared name (`issue_count`) and bindable elements without a row (`unbound`). `grid` gives the row totals (missing, bound, conflict, rows with errors) and the element totals (bound, unbound, off).
- `grid_rows` pages the view order 64 rows at a time (`GRID_PAGE`). Each row has its status, its issues (`blank-key`, `duplicate-key`, `key-error`, `key-note`), its bound holders and a free key suggestion. The order is cached per revision and query.
- `binding` reads the one selected element: bind status, first row when bound, name issues and up to 3 free name suggestions when the name has an error. Text and images get `Off`, since the contract has no `none` status.
- `rows` fills each row's name issues and bind status, and filters by `issues_only` and `unbound_only`. `selected_row.errors` counts selected elements with a name error or a shared name. `selection.rowless` counts selected bindable elements with a clean name and no row, for two or more selected.
- `pick_at`, `pick_handle`, `pick_turn` and `query_rect` through the spatial index
- `suggest_name`, `key_options` (8 at most), `key_plan` and `key_pairs`
- `snap_point` against every shown shape and the canvas lines. It caches the targets per revision and returns the point as is when snap is off.
- `prepare`, `install`, `hover`, `move_camera`, `take_changes`, `versions`
- `start_gesture`, `move_gesture`, `commit_gesture` and `cancel_gesture` for move, resize, rotate, marquee and style gestures, with snap guides
- `dispatch` for `Undo`, `Redo`, `Select`, `Patch` (style, flags, text, font size and name), `Toggle`, `Remove`, `MoveBy`, `Place`, `Resize`, `Rotate`, `Align`, `Reorder`, `Restack`, `Duplicate`, `Add`, `Canvas`, `RenameProject`, `EditText`, `ReplacePath`, `RenameTo`, `ApplySuggestion`, `FixNames`, `PreviewKeys`, `ClearKeys`, `ApplyKeys`, `Snap` and the grid edits
- `SelectIntent::Key` selects the top bindable holder of the key. An empty key clears the selection.
- A name patch on one shape renames it. On several shapes it numbers them `name_1`, `name_2` and so on in reading order, past names that other shapes hold.
- `FixNames` gives each name with an error a clean free name, and each shared name a free name for all but the lowest holder. It skips names that are grid keys. It works on all flagged shapes or on the selection.
- The grid edits are `SetCells`, `WriteBlock`, `InsertRows`, `AddKeyRows`, `AddElementRows`, `AddSelectionRows`, `RemoveRows`, `MoveRows`, `InsertColumns`, `RemoveColumns` and `RenameHeader`, plus `ReplaceGrid` for the import. Column 0 cells and all headers get `clean_name`, and other cells get `clean_cell`. An empty column 0 header becomes `name`. A pasted block adds `column_N` headers and blank rows as it needs. Each edit is one undo step.
- `ReplaceGrid { grid, label }` normalizes the grid as `mappd_names::grid::NameGrid::normalize` does, then swaps it in one undo step. An empty label gives `Import grid`. The import sends `Import names` or `Merge names`.
- A grid edit that fails on the grid limits (50 columns, 1,000,000 cells), a bad range or the key column sets `GridInfo.problem`. The next grid edit that works, or `ClearGridProblem`, clears it.
- A key preview marks `Keys` when it starts or ends, and on any doc, selection, grid or rows change while it is on. `ApplyKeys` renames the shapes as `Assign keys` in one undo step and ends the preview.
- The sort in the view key order compares digit runs as numbers. It ignores case and accents, as the web `Intl.Collator` with `sensitivity: "base"` does. It drops the combining marks after an NFD split, so it does not match every collator rule, such as `ß` against `ss`.
- `EditText` sets the text, width and height (at least the font size) in one undo step. Unturned text moves to the given top. Turned text keeps its turned top-left corner. Empty text deletes the shape as `Delete` and clears the selection.
- `ReplacePath` sets a path's data for the pen's "Continue path" and "Close path". It is `Stale` when the element is gone, differs from `before` or is not a path. A locked or hidden path gives `Locked`. `closed` follows the last node (`PathData::is_closed`). The path becomes the selection. The Rust path has no chunk stamps, so web `stampPath` has no port.

Still fake: everything in the table above.

## Web to Rust

| Web (`apps/web/src/engine`) | Rust |
| --- | --- |
| `access.ts` mode table | `access::Access::check` |
| `gridView.ts` `rows`, `binding`, `gridTotals`, `keySuggestion` | `Engine::grid_rows`, `Engine::binding`, `Engine::grid`, `key_suggestion` |
| `indexCore.ts` `keyIssues`, `bindStatus`, `withIssues`, `unbound`, `rowTotals` | `names::Names` |
| `views.ts` `nameSuggestions`, `countBindable`, `countSelectionErrors` | `Engine::name_suggestions`, `selection.rowless`, `selected_row.errors` |
| `topics.ts` bit mask | `mappd_model::engine::{Changes, Slice}` |
| `publisher.ts` mark and flush | `Engine::mark`, `take_changes`, `take_scene` |
| `document.ts` `byId` and `order` | `document::Document` |
| JS `Map` insertion order | `Document::arrival`, an arrival number per slot |
| `history.ts` | `history::History` |
| `entryCost` | `history::ENTRY_COST` |
| `historyLimits` | `mappd_model::engine::{HISTORY_ENTRIES, HISTORY_BYTES, PAYLOAD_BYTES}` |
| `session.ts` | `session::Session` |
| `steps.ts` `selectionFor` | `Session::resolve` |
| `prepare.ts` time-sliced steps | `prepare::Prepare::run` on any thread |
| `projections.ts` slices | `projections::Projections` and the trait reads |
| `projections.ts` cached search orders | `Projections::order` |
| `engine.ts` `run`, `undo`, `redo` | `Engine::run`, `Engine::undo`, `Engine::redo` |
| `actions.ts` `applyAction` | `Contract::dispatch` |
| `edits.ts` `setFields`, `removeElements`, `setProjectName` | `commands::{set_fields, remove_selection, set_project_name}` |
| `stageInput.ts` text commit, `textEditor.ts` `pinnedSpot` | `commands::edit_text` |
| `edits.ts` `replacePath`, `pathEdit.ts` `closedOf` | `commands::replace_path`, `PathData::is_closed` |
| `indexCore.ts` `names`, `bindCount`, `keyRows`, `bindRevision`, `rowStatus`, `rowHasError` | `names::Names` |
| `keyAssign.ts` `isFreeKey`, `freeKeysIn`, `rankKeys`, `planKeys`, `FreeKeys` | `keys::{is_free_key, free_keys_in, rank_keys, plan_keys}`, `Engine::free_keys` |
| `nameEdits.ts` `assignNames`, `takenBesides`, `suggestName` | `commands::assign_names`, `Names::besides`, `Contract::suggest_name` |
| `gridView.ts` `GridView.order` | `keys::grid_order` |
| `gridEdits.ts` `setCells`, `writeBlock`, `insertRows`, `insertBlankRows`, `addKeyRows`, `addElementRows`, `removeRows`, `moveRows`, `insertColumns`, `removeColumns`, `renameHeader`, `replaceGrid` | `grid_edits` |
| `engine.ts` `runGrid`, `clearGridProblem`; `gridView.ts` `gridProblem` | `Engine::run_grid`, `Engine::clear_grid_problem`, `grid_problem` |
| `nameEdits.ts` `rename`, `renameEach`, `fixedName`, `fixNames`, `applySuggestion` | `commands::{rename, rename_each, fix_names, apply_suggestion}`, `names::fixed_name` |
| `NamesView.ts` `DownloadMapping` holders | `Contract::key_holders` |
| `engine.ts` `previewKeys`, `keyPlan`, `applyKeys`, `keySuggestions` | `Engine::preview_keys`, `Engine::plan`, `Engine::apply_keys`, `Contract::key_options` |
| `indexes.snapTargets(emptySelection)` with `snapPoint` | `Contract::snap_point` |
| element objects | `Arc<mappd_model::doc::Element>` |
| reference equality on elements | `Arc::ptr_eq` |
| "busy during planning" error | The borrow checker blocks it. |

## Tests

- `tests/engine.rs` ports the in-scope cases of `engine.test.ts`.
- `tests/history.rs` ports `history.test.ts`. It checks the byte count against an independent count over 1,500 random steps.
- `tests/contract.rs` drives the trait with the sample project.
- `tests/names.rs` covers the name index, key options, key previews, key apply and name suggestions.
- `tests/grid.rs` covers the grid reads, the binding, row issues, renames, fix names, the key select, the grid edits with undo, the grid problem and `key_holders`.
- `tests/edits.rs`, `tests/gestures.rs` and `tests/queries.rs` cover the edit plans, the gestures and the hit tests.
- `tests/starry.rs` loads the 200,000-element starry-night demo and times each read. Run `cargo test --release -p mappd-engine --test starry -- --nocapture` to see the numbers.
