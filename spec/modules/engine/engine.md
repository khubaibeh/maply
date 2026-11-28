# Engine

The engine runs in sync, and each open project has one. No part of it may cost speed on the editing path.

## Files

| File | Holds |
| --- | --- |
| `engine.ts` | `Engine` and `EngineController`, the client types |
| `steps.ts` | Shared steps: gate, plan, commit, apply, publish, select |
| `parts.ts` | The parts each step reads with `yield*` |
| `commands.ts` | Commands, plans, outcomes, errors |
| `document.ts` | The document and its read view |
| `indexes.ts` | R-tree, names, locks, size heaps, snap targets |
| `history.ts` | Undo and redo stacks, byte count, pins |
| `session.ts` | Selection, gestures, preview, camera |
| `access.ts` | Modes, needs, phases |
| `publisher.ts` | Topics, commits, the frame flush |
| `projections.ts` | Slices, rows, cells, the stage read view |

## Parts and calls

```mermaid
flowchart LR
  subgraph UI["Effect UI (project scope)"]
    LP[Left panel] & RP[Right panel] & SB[Status bar] & GR[Grid view]
  end
  subgraph Stage["Stage Mount (owns the rAF)"]
    IN[Pointer + keys] --> DRAW[Scene + overlay]
  end
  subgraph Engine["Engine"]
    CTL[EngineController.setMode / close] --> ACC{Access}
    ACC --> CMD[run / undo / redo]
    ACC --> GES[gestures]
    ACC --> SEL[select intent]
    DOC[(Document)] --- IDX[(Indexes)]
    HIS[(History)] --- SES[(Session + preview)]
    PRJ[(Projections)] --- PUB[(Publisher)]
    SCN[(Scene read view)]
  end
  IN -->|start / move / commit / cancel| GES
  IN -->|pickAt / pickHandle| IDX
  DRAW -->|scene, once per mount| SCN
  DRAW -->|flush at end of rAF| PUB
  LP & RP & SB & GR -->|"slice / rows / cells + generation"| PRJ
  PUB -->|onFrame mask| UI
  PUB -->|onCommit, every edit| SAVE[Save queue]
```

## A drag

```mermaid
sequenceDiagram
  participant S as Stage rAF
  participant E as Engine
  participant P as Session preview
  participant D as Document + Indexes + History
  S->>E: startGesture(intent) → id
  Note over E: lock check, snap targets from cache in O(1)
  loop every frame
    S->>E: moveGesture(id, sample) → MOVED
    E->>P: update preview in place
    Note over D: untouched
    S->>E: flush()
    S->>S: draw cached bitmaps + preview
  end
  alt release
    S->>E: commitGesture(id, last sample)
    E->>D: one change set, one history entry
    E-->>S: onCommit + frame marks
  else Escape
    S->>E: cancelGesture(id) → CANCELLED
    E->>P: drop preview, zero writes
  end
  S->>E: late call with old id → stale
```

## One edit

```mermaid
flowchart LR
  A{gate: mode, phase, gesture} -->|denied| R[rejected]
  A --> B["plan (phase = planning)"]
  B -->|rejected| R
  B -->|unchanged| U[no revision, no publish]
  B -->|"planned, empty"| S[selection only]
  B -->|planned| C[document.apply]
  C --> D[indexes.apply: per item / bulk / shift-all]
  D --> E[session.reconcile + replace]
  E --> F[history.record]
  F --> G["publish (phase = dispatching)"]
```

## Moving selection on the stage

```mermaid
flowchart TD
  A{selection in paint order?} -->|all selected| X[one selection bitmap]
  A -->|one unbroken run| Y[lower bitmap + selection + upper bitmap]
  A -->|scattered| Z{overlap redraw fits budget?}
  Z -->|yes| Z1[rebuild overlapping areas in paint order]
  Z -->|no| Z2{lift approved?}
  Z2 -->|yes| L[selection on top while moving]
  Z2 -->|no| F[failed gate]
```

## Modes

The engine checks the gesture id before the mode, so an old call always gets `stale`.

| Call | loading | read-only | ready | closed |
| --- | --- | --- | --- | --- |
| `slice`, `rows`, `cells`, `moveCamera` | yes | yes | yes | no |
| `hover`, `pickAt`, `pickHandle` | null | yes | yes | no |
| `select`, marquee | no | yes | yes | no |
| `run`, `undo`, `redo`, edit gestures | no | no | yes | no |
| `applyRemote` | yes | yes | no | no |

`closed` is final. `setMode` ends a gesture only when the new mode forbids it.

## Rules

1. A gesture lives in the Session preview. The document, indexes, history and save queue stay untouched until commit.
2. Each gesture call carries a `GestureId`. `commitGesture` takes the last sample first. `cancelGesture` writes nothing.
3. Only move, resize and vertex gestures get snap targets. They come in O(1) from a cache built in idle time. If the cache is not ready, snapping uses the artboard only.
4. Locks block move and resize. `pickHandle` returns null for a locked selection. Vertex and crop gestures check their target at start.
5. A command reads the document, indexes and selection through read-only types. All checks that can fail run during planning, before any write.
6. A write during planning or during commit listeners gets `busy`. There is no commit queue. Listener errors stay isolated.
7. An edit runs in this order: document, indexes, selection, history, publish.
8. Undo applies the stored change set backward. It builds no inverse.
9. `select` returns `busy` during a gesture. The marquee resolves against `gesture.selection` with its `inside` and `add` flags.
10. The UI selects by intent, including a Shift range. It never sends 50k ids.
11. `TopicMask` numbers carry every mark, so no flush allocates.
12. The stage rAF is the only frame driver. It calls `moveGesture`, then `flush`, then draws. With no stage attached, the Publisher runs its own rAF.
13. Each topic has one immutable slice. Slice, row and cell queries carry the generation. A stale generation returns null.
14. Rows and cells come in bounded windows. The filtered id list gets cached per generation, filter and the revisions that affect it. Camera, preview and fill changes never rebuild it.
15. The stage reads one live view per mount: document, indexes, selection, gesture and camera. It never copies elements per frame.
16. Fixed results are shared constants: `MOVED`, `CANCELLED`, `SELECTED`, `UNCHANGED`, `busy`, `stale`.
17. The pointer path uses a scratch area, reused traversal stacks and caller-owned output arrays. Production client calls are plain sync calls.
18. Index updates look at the changed fields. A fill change never touches the tree. Shift-all applies only when one vector moves every indexed box.
19. R-tree boxes hold paint bounds with real stroke outsets. Each box carries its `orderKey`, so a pick needs no sort.
20. The minimum canvas size uses two max heaps over element width and height, as in v1. They compact when stale entries outnumber live ones. A move never touches them.
21. The name grid stores cell changes. A name-to-row index serves renames.
22. History bytes = undo `before` bytes + redo `after` bytes + change-set structure + fixed entry cost. A field counts only when its identity changes. Each entry charges its `selectionBefore` in full, and its `selectionAfter` only when it differs. All sizes are upper bounds.
23. History keeps asset pins. When history becomes an asset's last holder, the save that drops the durable ref to 0 also writes a lease row. The lease lasts as long as that tab's Web Lock.
24. Each asset gets its ref or lease row before the commit that uses it. A new blob writes the row in the same transaction as its put. A reused hash checks that the blob still exists, then puts the bytes again or rejects the edit.
25. The collector runs only when the save queue is empty. Its last check and the delete share one IndexedDB transaction.
26. Saves track a dirty generation for each record. Records get decoded once, at load and import.
27. Path and text caches key on shape and layout inputs, never on the whole element.
28. The overlay is imperative SVG inside the stage Mount. The engine Layer lives at project scope, so a switch to the grid keeps history.
29. Text and image elements have `bindable: false`.
30. Bitmap memory = CSS width × CSS height × DPR² × 4.
31. A read-only tab changes its document only through `applyRemote` or `load`. Neither writes history or calls `onCommit`, so the save queue never sees them.
32. `applyRemote` builds `before` from the document itself. It returns `busy` during a gesture and `stale` when the generation moved.
33. A user edit to a missing id gets `rejected`, never an upsert. New elements from another tab arrive only through `applyRemote`.
34. Gesture ids stay unique across loads.
35. An element payload caps at 32 MB. The history byte pass checks it for each changed payload field and returns `invalid` before any write. A move skips it.
36. `load(project, "session")` keeps the surviving selection, the anchor and the camera. A takeover load uses `"fresh"`.

## Owners

| Owner | Holds |
| --- | --- |
| Stage spec | rAF, overlay, input, scene caches, `attachStage` |
| Query spec | Generation keys, idle lifetime, row and cell limits |
| Persistence spec | Dirty-generation acks, decode at load, leases, collector |
| Project spec | Web Lock, takeover, read-only follow, `applyRemote` and `load` callers |

## Your decisions

| Question | Options |
| --- | --- |
| Lift on drag | Allow the selection on top while it moves, or count a slow scattered drag as a failed gate |
| One edit over 64 MB | Keep it and drop older entries with a warning, or make it non-undoable |
| Style scrub at 50k | Pick the preview form if an exact preview misses 16.7 ms. A throttled full repaint does not pass |
| Marquee over many elements | Pick what shows above the measured cap. The final selection stays exact |

## Tests

| Test | Gate |
| --- | --- |
| Release of a 50k drag | Pointer-up to next frame ≤ 100 ms, first hover after ≤ 16.7 ms |
| Input lag | Input to paint during a drag takes one frame |
| Scattered selection drag | Pixel match with a full ordered repaint, then frame time |
| Index crossover | Per-item vs bulk rebuild point, shift-all time |
| Snap cache | 50k build time, how often the artboard fallback runs |
| Style scrub | Exact cached or worker preview with 50k selected |
| Marquee | Bounded search and tint, release time |
| Bitmap memory | Real stage × 3–4 bitmaps at DPR 1, 2 and 3 |
| 50k load | First paint ≤ 1.5 s, Schema vs hand guard |
| 50k save | One sliced transaction, crash recovery, frame cost during a drag |
| History bytes | Formula vs a brute-force count over random undo, redo, eviction |
| Row list | Live streams and cost after a fast fling |
