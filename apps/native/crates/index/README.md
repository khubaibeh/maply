# mappd-index

The spatial index of the engine, ported from `apps/web/src/engine/indexes`.
It answers two queries: "which shapes touch this rect" and "which shape is on top at this point".
It knows nothing about shapes. The engine owns the document and passes bounds, z-order and hit tests as closures.

## Parts

| Module | Public types | Role |
| --- | --- | --- |
| `slots` | `Slot`, `SlotTable<Id>` | Maps ids to dense slots. A slot never changes for an id. |
| `index` | `Index<Id, K>`, `Edit<K>`, `Change`, `GroupMove<K>`, `Direction`, `Stamp`, `IndexInput`, `BuiltIndex`, `Install` | The index and its update model. |
| `heap` | `MaxHeap` | Max of one value per slot, with lazy delete. The engine uses two for min width and min height. |
| `order` | `JsOrder` | Orders values as JS `<` does. Strings compare by UTF-16 code units. |
| `flat_tree` (private) | | Packed R-tree, node size 16, sort-tile-recursive layout. |
| `spatial` (private) | | Base tree plus up to 16 transform groups plus up to 4 delta trees (the forest). |

`Id` is the element id (`Hash + Eq + Clone`, plus `JsOrder` for `pick`).
`K` is the id of a change set (`Hash + Eq + Clone`).
Bounds are `kurbo::Rect` with `x0 <= x1` and `y0 <= y1`. Use the paint bounds of the shape.

## API

```rust
let index = Index::load(stamp, elements.iter().map(|e| (e.id.clone(), paint_bounds(e))));

let slot = index.enter(id);
index.apply(edit, Direction::Forward, revision, now, |slot| bounds_of(slot));

let n = index.search(rect, |slot| bounds_of(slot), &mut ids);
let n = index.search_capped(rect, limit, |slot| bounds_of(slot), &mut ids);
let top = index.pick(point, tolerance, |slot| order_key_if_pickable(slot), |slot| hits(slot, point, tolerance));

if index.index_due(now, revision) {
    let input = index.input(stamp, |slot| bounds_of(slot));
    let built = input.build();
    index.install(built, stamp, |slot| bounds_of(slot));
}
index.replay(budget, Instant::now, |slot| bounds_of(slot));
```

- `bounds_of(slot)` returns `None` for a removed element. The index uses that as the liveness test.
- `pick` takes the rank closure for z-order. Return `None` for locked or hidden elements. The winner is the hit with the largest `(rank, id)`.
- `pick` compares ranks and ids with `JsOrder`, so string ids tie-break by UTF-16 code units, as on the web. Rust `String` order differs for ids with characters above U+FFFF.
- `JsOrder` covers `str`, `String`, `Box`, `Rc`, `Arc`, references and the integer types. For a newtype id, implement `JsOrder` in the crate that owns the type, or index by `String`.
- `IndexInput` and `BuiltIndex` are `Send`. Run `input.build()` on a worker thread.
- `Index::new(table, built)` installs a bulk load built off the main thread. It replaces the web `Indexes.swap`.

## What the engine calls on each document change

1. For each added element, call `index.enter(id)` to get its slot. Reuse the slot for an id that comes back.
2. Write the new document state first. The bounds closure must see the state after the change.
3. Build one `Edit` per change set and keep it in history next to the change set, as `Arc<Edit<K>>`.
   - `key`: the id of this change set.
   - `changes`: one entry per element change, in change-set order.
     - `Added(slot)` and `Removed(slot)` for adds and removes.
     - `Reshaped(slot)` for an update where `geometryChanged(before, after)` is true.
     - `Restyled(slot)` for any other update, such as a reorder or a fill change.
   - `moves`: the `members` of each `SlotMove`, or empty.
   - `group`: `Some` only for a certified transform. Set `origin` to `changeSet.origin ?? changeSet`.
4. Call `apply(edit, Forward, revision, now, bounds)` on commit and redo. Call it with `Backward` on undo.
5. After a document load, build a new `Index` with `Index::load` or `Index::new`.
6. Each frame, call `index_due`. If true, build off the main thread and `install` the result. Call `replay` with a budget while `has_pending` is true.

## Web to Rust

| Web | Rust |
| --- | --- |
| `flatTree.ts` `buildTree`, `entryPositions` | `FlatTree::build`, `FlatTree::entry_positions` |
| `flatTree.ts` `TreeWalker.each` | `FlatTree::query`, returns `ControlFlow` |
| `heap.ts` `MaxHeap` | `heap::MaxHeap`; `peek` returns `Option<f64>` in place of `0` |
| `spatial.ts` `Spatial` | `spatial::Spatial<K>`; `WeakMap<ChangeSet>` becomes `HashMap<K>` |
| `spatial.ts` `Group` | private `Group`; `id` is the array index; `version` is gone |
| `domain/geometry.ts` `compose`, `invert`, `mapBox` | `Affine * Affine`, private `invert`, private `map_box` with the same arithmetic |
| `indexCore.ts` `slotOf`, `idOf`, `slot()` | `SlotTable` |
| `indexes.ts` `Indexes.apply` | `Index::apply` |
| `indexes.ts` `search`, `pick` | `Index::search`, `Index::search_capped`, `Index::pick` |
| `indexes.ts` `indexDue`, `input`, `install`, `replay` | same names on `Index` |
| `indexes.ts` `buildIndex` | `IndexInput::build` |
| `indexes.ts` `Indexes.swap` | `Index::new` |
| `indexLimits` groups 16, forest 4, replayWeight 512, quietMs 60, rebuildWithinMs 300, logEntries 4096, bulkFloor 2048 | private consts with the same values |
| `ChangeSet` | `Edit<K>` |

## Behavior kept

- The same tree layout, with the same radix sort keys and tie breaks. `search` returns ids in the same order as the web.
- The same group, forest, retire and revive rules, and the same install and replay rules.
- The same pick rule: the largest `(orderKey, id)` among hits, with JS string order.

## Behavior changed

- `search_capped` stops the whole walk at the limit. The web can return up to one extra id per forest tree. Callers that test `count > limit` see no change.
- The web `putForest` returns early while a capped search left `halted` set. That drops slots from the index. Rust has no such state.
- `put_forest` skips a slot that appears twice in one batch. In the web, a repeat corrupts the live count of an older delta tree.
- A pending replay tracks its log position by sequence number. In the web, a log trim shifts the cursor. Rust drops the pending replay in that case.

## Out of scope

These parts of the web index need domain types or document state, so they stay with the engine:

- names and duplicate checks, `issueCount`, `withIssues`;
- grid key rows and binding counts, `rowsRevision`, `bindRevision`;
- the locked set, asset refs and type counts, `liveCount`;
- drift anchors: `shift`, `settle`, `settleAll`, `driftCount`;
- `heldBox`, `heldBytes`, `measure`, `measuredBits`;
- `contentVersion`;
- `selectable`;
- the snap index;
- the element cache;
- the `TopicMask` that `apply` returns. Rust `apply` returns nothing, and the engine works out its own change topics.
- web-only state and getters with no use in Rust: `visits`, the `replayCost` getter, `forest`, `groups`, `base`, `pending`, `groupOf`, `matrixOf`.

The engine keeps its min-size heaps with `MaxHeap`.
`selectable` can use `SlotTable::in_entry_order` for the web `inIdOrder` check.

## Tests

- `tests/golden.rs`: a 60-step run of moves, reshapes, adds, removes, bulk retire and revive, and undo. Each step hashes the order of ids from 8 searches. The hashes match the web code run under node.
- `fixtures/golden.ts` makes those hashes from the web code in `apps/web/src/engine/indexes`. Run `node apps/native/crates/index/fixtures/golden.ts` from the repo root with Node 23.6 or later. It prints the 61 hashes as JSON; paste them into `WEB` in `tests/golden.rs`.
- `tests/indexes.rs`: ports of both `indexes.test.ts` cases against brute force, plus cap, tie break, stale install and budgeted replay cases.
  - It also has one regression test for each change in "Behavior changed", and a UTF-16 tie-break test with non-ASCII ids.
- `tests/heap.rs`: heap cases against a brute force model.
- `tests/timing.rs`: a starry-night sized scene of 200,000 boxes. Run `cargo test --release --test timing -- --nocapture` to see the numbers.
  - The limits sit about 3 times above the slowest debug runs, and 4 to 5 times above release runs. Debug and release have separate limits.
