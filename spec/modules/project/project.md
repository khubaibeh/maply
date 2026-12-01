# Project

This module decides which tab edits a project and how the other tabs follow it. Nothing here may cost speed on the editing tab.

## Files

Paths are under `src/persistence`.

| File | Holds |
| --- | --- |
| `service.ts` | Open and close. `OpenProject.role` in `state.ts` holds the ownership state |
| `takeover.ts` | Takeover and handoff |
| `follower.ts` | The follow run |
| `ownership.ts` | Owner locks and the wait for them |
| `follow.ts` | The follower base, change reads and patch plans |
| `format/records.ts` | Heads, log slots and limits |

## The user's case

1. Tab 1 has the project open and owns it.
2. Tab 2 opens the same project. The lock is busy, so tab 2 opens read-only with **Take over**.
3. Tab 2 takes over. Tab 1 goes read-only, saves, clears its history and releases the lock. Tab 2 takes the lock, loads from storage and turns on editing.
4. Tab 2 deletes element X. The next save writes the delete and posts a `saved` hint.
5. Tab 1 is visible: it catches up from storage and X goes away, with its handles and its selection. Tab 1 is hidden: nothing happens until it comes back. Then it checks storage before it allows picks.
6. Until tab 1 catches up, it may still show X. It cannot move X, because it is read-only. If tab 1 takes over again, it loads fresh first, so no old drag or draft can bring X back.

## Takeover

```mermaid
sequenceDiagram
  participant R as Reader tab
  participant B as BroadcastChannel
  participant O as Owner tab
  participant S as IndexedDB
  R->>R: queue lock request (abortable)
  R->>B: takeover{requestId, targetEpoch}
  B->>O: takeover
  O->>O: gate submit and blur, keep drafts, setMode read-only
  O->>S: final flush, retire history leases
  alt flush ok
    S-->>O: complete
    O->>O: endSession, release lock, become follower
    O->>B: handoff released
    R->>R: lock granted
    R->>S: read snapshot
    R->>R: prepare and install fresh
    R->>S: claim: bump epoch
    R->>R: setMode ready
  else flush failed
    O->>O: stay owner, setMode ready
    O->>B: handoff failed
    R->>R: stay read-only, can cancel
  end
```

## A read-only tab catching up

```mermaid
flowchart TD
  T[trigger] --> F{follower and visible?}
  F -->|no| N[note seq only]
  F -->|yes| H[read head]
  H -->|missing| X[closed, offer Save as new]
  H -->|seq ≤ lastSeq| D[done]
  H --> C[changesSince: plan from log slots]
  C -->|location mismatch| M[resume: bridge, refetch changed pages]
  M --> C
  C -->|gap| Q[wait for owner quiet 300 ms]
  Q --> L[chunked snapshot + bridge, prepare and install keeping selection]
  C -->|patch| Z{small?}
  Z -->|yes| A{applyRemote}
  Z -->|no| PI[prepare in slices, then install]
  PI --> A
  A -->|busy: marquee| W[defer until gesture ends]
  A -->|installed| P[advance lastSeq, run again if a hint came]
```

## When a read-only tab syncs

| Situation | Syncs? | What happens |
| --- | --- | --- |
| Owner commits, not yet saved | No | The owner sends nothing. Lag includes the save delay |
| Owner save completes, reader visible and idle | Yes | One catch-up at a time. A hint during a run sets `again` |
| Reader hidden | No | It keeps the highest seq. One catch-up runs when it becomes visible |
| Reader frozen | No | No code runs. On `resume` it checks storage first |
| Reader in bfcache | No | On `pageshow` it checks storage first |
| Reader comes back (visible, pageshow, resume) | Yes | Mode `loading` until the check matches or the catch-up installs. Camera stays live, picks wait |
| Reader drags a marquee | Deferred | `applyRemote` returns busy. It runs once the gesture ends, is cancelled or loses capture |
| Dialog or menu open | Yes | A dialog whose target is gone closes |
| Takeover in progress in this tab | No | The claim reads its own snapshot |
| Another tab takes over | Yes | The new owner keeps `seq` going, so readers keep following |
| Handoff failed | No | The old owner keeps unsaved work, so it must never follow |
| Hint lost or no BroadcastChannel | Later | Checks on visible, focus, pageshow, resume, and every 5 s while visible |
| Hints repeat or arrive out of order | No harm | Hints only trigger a check. Storage decides |
| Owner saves only the camera or thumbnail | No | These saves do not move `seq` |
| Owner crashes mid-save | No | The transaction aborts. The old head stays |
| Schema upgrade | No | The tab closes its connection and enters `closed`. A clean reader reloads when visible |
| Project deleted elsewhere | No | `closed`, with "Save as new project" |
| Catch-up fails on a storage error or corrupt data | No | Status `behind` holds the reason. The top strip shows it with Reload |

## Issues

| Issue | Fix | Cost on the owner |
| --- | --- | --- |
| Reader shows old state | Follow saved state, never memory. No fixed freshness promise | One hint per save |
| Selection, anchor, hover or crop on removed ids | `applyRemote` reconciles them | 0 |
| Flicker while catching up | Merge the range, apply once, publish once | 0 |
| Flicker on reload | Keep the old document on screen, prepare off the frame, swap with one `install`, keep the surviving selection and camera | 0 |
| A chunked read mixes two saves | The bridge overlays every key changed during the read | 0 |
| A big path changes during a read | Chunks keyed by element, chunk and version. On a mismatch, install nothing and resume | 0 |
| Reader reads slow down owner saves | Each reader transaction ≤ 1000 records and ≤ 256 KiB, one at a time per tab. Jitter only on retry | ≤ one reader transaction of wait |
| Two tabs race for the lock | Only the lock grant gives ownership. Requests carry an id and a target epoch | One lock request |
| Owner never answers | No steal. The reader waits or cancels | 0 |
| Late worker or save callback after handoff | Each write transaction checks epoch and incarnation | One header read per write transaction |
| Draft or IME open during takeover | Gate handlers by token, keep every dirty draft as copyable text | One sealed draft |
| Old owner keeps undo | History clears after the final flush completes | 0 |
| A reader needs an image the owner dropped | Collector waits 10 min after the last ref goes | Blobs stay on disk longer |
| Quota or flush failure during handoff | Keep the lock, the history and the dirty data. Show retry and export | 0 |
| v1 copy runs in two tabs | Own lock, marker recheck, copy and marker in one transaction | 0 |

## Rules

1. One Web Lock per project, `maply-v2:project-<id>`, taken with `ifAvailable`. Only the lock grant makes a tab the owner.
2. A requester acquires the lock first, then loads, then turns on editing. A timeout never gives ownership, and no tab takes the lock by force.
3. On handoff the owner gates submit and blur handlers, ends its gesture with `setMode("read-only")`, flushes, retires its history leases in the final flush transaction, clears history after `complete`, and then releases.
4. A failed flush keeps the lock, the history and the dirty data. The requester stays read-only.
5. Ownership state stays apart from engine mode. Only a tab in state `follower` follows storage.
6. Readers follow saved IndexedDB state only. The owner never sends change sets or elements over BroadcastChannel.
7. A hint is a trigger. Every hint, including `deleted` and `handoff`, gets checked against storage or the lock.
8. Each save that touches elements, the grid, or project meta writes one log slot, keyed `[projectId, incarnation, seq % 256]`. Saves of views, the thumbnail or the updated time move nothing.
9. A slot lists typed keys: element pages, payload pages, grid blocks and meta, each with a version and size. It also lists removed ids and a maintenance flag. Past 64 KB it stores `reload: true` instead.
10. No stored record exceeds 64 KB, except blobs. Element pages hold up to 64 elements. Path chunks and long text live in payload pages. Grid rows use blocks.
11. One element payload caps at 32 MB. Every plan that grows a payload checks it in the history byte pass and returns `invalid` before any write.
12. A header refers to its chunks by element, chunk and version. A header-only edit rewrites only its element page.
13. A reader plans its reads from the log slots. Each readonly transaction holds at most 1000 records and 256 KiB. A scan with no plan stops after the item that crosses the cap.
14. A read that spans transactions ends with a bridge: it reads the head and the slots since the start, then overlays every key they list. The bridge itself caps at 1000 keys and 256 KiB, else it is a gap. The install equals one saved head.
15. A location mismatch holds back the whole install. The reader resumes from its staged set, rebuilds its locator and refetches only the changed pages. A gap restarts it.
16. A gap waits for owner quiet (no hint for 300 ms), then reads in chunks. A reader never holds a 50k transaction.
17. Catch-ups over 1000 records run at most once per 2 s. Small ones run at once. Takeover checks never wait.
18. A small patch goes through `applyRemote`. A large one goes through `prepare` and `install`. The choice weighs bytes and install work.
19. `lastSeq` moves only after a successful install.
20. Hidden readers free stage bitmaps after 30 s, best effort.
21. Readers write no leases. A missing blob shows a placeholder and triggers one head check. Export, copy and "Save as new" check their blobs and report missing ones.
22. Rename and delete need the project lock or a request to its owner.
23. With no BroadcastChannel, an IndexedDB mailbox carries takeover requests. The owner checks it on focus, after each save, and on a slow timer.
24. On takeover, every dirty draft stays on screen as copyable text. It cannot submit.
25. A requester whose owner never answers shows "Waiting for the other tab" with Cancel and a hint to close that tab.
26. An element over 32 MB gets rejected with a notice that names its size and the limit. The app never simplifies it without asking.
27. An owner tab that freezes saves first, then releases the lock. It comes back read-only and offers Take over.

## Saves

The Persistence spec owns these rules. This module depends on them.

1. A save starts after 300 ms idle or 2 s max, and never during a gesture.
2. A save must start within 10 s of the oldest unsaved accepted edit. A gesture never resets that clock. Completion depends on IO.
3. A flush on `hidden`, `freeze`, `pagehide` or handoff starts at once, even during a gesture. The preview is never saved.
4. A save is one readwrite transaction, fed in slices from request callbacks. A slice checks the time after each page and stops after 1 ms.
5. A crash aborts the whole save, so the old head stays.
6. The page split test and slot sizes use an O(1) size bound for each element. A split carries newer dirty marks to the new page.
7. A save checks the owner epoch and incarnation inside its transaction.
8. The collector deletes a blob only 10 min or more after its last ref went, and only after the removing save is durable.
9. Saves during a gesture ship only if the overlap test passes at 60 and 120 Hz. A failure means a redesign.

## Engine calls

| Call | Use |
| --- | --- |
| `prepare(source, keep)` | Builds a load or a large patch off the frame. `"session"` keeps the surviving selection and anchor. `"fresh"` resets them |
| `install(prepared)` | Swaps in ≤ 2 ms and returns the generation. Busy during a gesture, stale when the selection or base moved |
| `applyRemote(expectedGeneration, patch)` | Installs a patch. Busy during a gesture, stale on a generation mismatch. No history, no `onCommit` |
| `endSession()` | Clears history on handoff |
| `setMode(mode)` | `loading` while a returning tab checks storage, `read-only` for a follower, `ready` for the owner, `closed` at the end |

## Owners

| Owner | Holds |
| --- | --- |
| Persistence spec | Transactions, pages, payload pages, bridge reads, compaction, leases, collector, save rules above |
| Query spec | Keep the last success visible, marked stale, across a generation change of the same incarnation |
| UI spec | Read-only notice, Take over and Cancel, "Updating", "Editing moved to another tab", copyable drafts |

## Tests

| Test | Gate |
| --- | --- |
| Save during a drag | Drag frame p95 and input-to-paint within 0.5 ms of a drag with no save, at 60 and 120 Hz. Include a save already running at gesture start, and one with 500 paths over 64 KB that rewrite their chunks |
| Readers vs owner saves | Owner save p95 with 1 and 3 visible readers catching up from a 50k move stays within 50 ms of no readers. Count slot and page IO (B5). `project.timing.test.ts` runs in the `timing` test project, after the unit tests and one file at a time, so other tests do not skew its clock |
| Reader catch-up | A 50k patch installs in ≤ 1 s. Time and peak memory for a 50k reload |
| Coherent reads | A random owner edit stream during chunked reads never installs a state that storage never held |
| Big path | Rename, move and point edits on a 2 MB path while a reader follows. No endless retry |
| Lifecycle | Freeze, resume, bfcache, discard and crash mid-save, with fault injection |
| Races | Two and three tabs racing for the lock and for takeover |
| Write counts | A header-only edit writes 3 records. A path edit writes 4. Maintenance saves count apart |

## Build notes

The code lives in `src/persistence/service.ts`, `state.ts`, `takeover.ts`, `follower.ts` and `follow.ts`. It follows this spec with the changes below.

| Spec | Build |
| --- | --- |
| `ProjectController` | Part of the persistence service. `OpenProject.role` holds the ownership state |
| Lock name | `mappd:project:<id>` |
| Locks and channel | Injected through `PersistenceOptions.locks` and `channel`. The defaults are `navigator.locks` and a `BroadcastChannel` named `mappd`. The layer scope owns the channel and the page listeners. Each hint, page event and `versionchange` runs as a fiber in a `FiberSet` that the scope closes |
| Lock lease | `acquireOwner` and `waitForOwner` return a `Lease`: the lock state and a child scope of the layer scope. The scope's finalizer frees the lock. A move to follower, a close, a delete, `versionchange` and a failed open or takeover close it, and layer shutdown closes any lease still open. An interrupt before the grant aborts the request's signal, and a grant that arrives after it frees the lock at once. The `ifAvailable` request takes no signal, since Web Locks rejects that pair |
| `changesSince` from slot plans | `readChanges` reads the head, the slots and every listed key in one readonly transaction. That makes the read coherent with no bridge |
| Read caps | Over 1000 records or 256 KiB, the read is a gap. A gap reloads with the chunked snapshot read, which keeps the selection |
| Follow base | The reader keeps page members and decoded payload chunks. Removed ids are the old members of changed pages that no new page holds |
| Old owner as follower | Builds its base from its locator and its own elements after the final flush |
| Small or large patch | Up to 2000 changed elements go through `applyRemote`. Larger ones go through `prepare` and `install` |
| Busy reader | A catch-up that meets a gesture tries again after 200 ms |
| Takeover target epoch | The reader reads the head just before it posts the request |
| Owner quiet before a gap | Not built. The snapshot read already bridges and retries |
| 2 s rate limit for big catch-ups | Not built |
| Freeing stage bitmaps after 30 s hidden | Not built |
| IndexedDB mailbox | Not built. A tab with no `BroadcastChannel` still finds saves with the 5 s poll, but it cannot ask for a takeover |
| Copyable drafts | A field turns read-only and keeps its draft. It cannot commit until editing comes back |
| Deleted project | The reader shows "Save as new", which creates a copy from its document |
| Schema upgrade | The tab flushes, releases the lock and offers Reload |

## Measured

`src/persistence/project.test.ts` runs every case with two to four tabs on one fake-indexeddb, a fake lock manager and an in-memory channel.

| Case | Result |
| --- | --- |
| Reader follows owner saves | Patch path, selection kept on survivors |
| Hidden reader | Nothing until visible, then `loading` until the check ends |
| Takeover and take back | Epoch bumps, history clears on the old owner, the old owner follows by patch |
| Owner never answers | The reader waits and can cancel |
| Handoff flush fails | Owner keeps lock, history and dirty data. The reader stays read-only |
| Freeze, versionchange, delete | Save first, then let go. A deleted project marks the reader removed |
| 50k move, one reader | Owner save 245 ms, reader catch-up 490 ms by reload |
| 50k moves, three readers | Worst owner save 268 ms with readers, 429 ms alone, so no slowdown |

The times come from fake-indexeddb in Node and are not browser numbers.
