# Project

This module decides which tab edits a project and how the other tabs follow it. Nothing here may cost speed on the editing tab.

## Files

| File | Holds |
| --- | --- |
| `project.ts` | `ProjectController` and its client type |
| `steps.ts` | Shared steps: follow, catch up, install |
| `parts.ts` | The parts each step reads with `yield*` |
| `ownership.ts` | Lock state, takeover requests, drafts |
| `follower.ts` | Sync triggers and the follower state |
| `bus.ts` | Hints, page lifecycle, the save queue port |
| `store.ts` | Heads, log slots, catch-up results, limits |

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
    R->>S: claim: bump epoch, read snapshot
    R->>R: load fresh, setMode ready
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
  C -->|block mismatch| M[resume: bridge, refetch changed blocks]
  M --> C
  C -->|gap| Q[wait for owner quiet 300 ms]
  Q --> L[chunked snapshot + bridge, one load keeping selection]
  C -->|patch| A{applyRemote}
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

## Issues

| Issue | Fix | Cost on the owner |
| --- | --- | --- |
| Reader shows old state | Follow saved state, never memory. No fixed freshness promise | One hint per save |
| Selection, anchor, hover or crop on removed ids | `applyRemote` reconciles them | 0 |
| Flicker while catching up | Merge the range, apply once, publish once | 0 |
| Flicker on reload | Keep the old document on screen, swap with one `load`, keep the surviving selection and camera | 0 |
| A chunked read mixes two saves | The bridge overlays every key changed during the read | 0 |
| A big path changes between header and blocks | Per-block versions. On a mismatch, install nothing and resume | 8 B per block in a header the save writes anyway |
| Reader reads slow down owner saves | Each reader transaction ≤ 1000 records and ≤ 1 MB, one at a time per tab, with 0–100 ms jitter | ≤ one reader transaction of wait |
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
9. A slot lists typed keys with their full-record size bound and block count. Past 64 KB it stores `reload: true` instead.
10. No stored record exceeds 64 KB, except blobs. A big element keeps a header and splits its payload into blocks of up to 64 KB. Grid rows use blocks too.
11. One element payload caps at 32 MB (512 blocks). Every plan that grows a payload checks it in the history byte pass and returns `invalid` before any write.
12. A header keeps one version per block. A header-only edit reuses the blocks and keeps their versions.
13. A reader plans its reads from the log slots. Each readonly transaction holds at most 1000 records and 1 MB. A scan with no plan stops after the item that crosses the cap.
14. A read that spans transactions ends with a bridge: it reads the head and the slots since the start, then overlays every key they list. The install equals one saved head.
15. A mismatched block holds back the whole install. The reader resumes from its staged set and refetches only the changed blocks. A gap restarts it.
16. A gap waits for owner quiet (no hint for 300 ms), then reads in chunks. A reader never holds a 50k transaction.
17. Catch-ups over 1000 records run at most once per 2 s. Small ones run at once. Takeover checks never wait.
18. `lastSeq` moves only after a successful install.
19. Hidden readers free stage bitmaps after 30 s, best effort.
20. Readers write no leases. A missing blob shows a placeholder and triggers one head check. Export, copy and "Save as new" check their blobs and report missing ones.
21. Rename and delete need the project lock or a request to its owner.
22. With no BroadcastChannel, an IndexedDB mailbox carries takeover requests. The owner checks it on focus, after each save, and on a slow timer.
23. On takeover, every dirty draft stays on screen as copyable text. It cannot submit.
24. A requester whose owner never answers shows "Waiting for the other tab" with Cancel and a hint to close that tab.
25. An element over 32 MB gets rejected with a notice that names its size and the limit. The app never simplifies it without asking.
26. An owner tab that freezes saves first, then releases the lock. It comes back read-only and offers Take over.

## Saves

The Persistence spec owns these rules. This module depends on them.

1. A save starts after 300 ms idle or 2 s max, and never during a gesture.
2. A save must start within 10 s of the oldest unsaved accepted edit. A gesture never resets that clock. Completion depends on IO.
3. A flush on `hidden`, `freeze`, `pagehide` or handoff starts at once, even during a gesture. The preview is never saved.
4. A save is one readwrite transaction, fed in slices from request callbacks. A slice checks the time after 64 records or 64 KB, whichever comes first, and stops after 1 ms.
5. A crash aborts the whole save, so the old head stays.
6. The split test and slot sizes use an O(1) size bound: base + segment count × largest segment size + 2 × string lengths.
7. A save checks the owner epoch and incarnation inside its transaction.
8. The collector deletes a blob only 10 min or more after its last ref went, and only after the removing save is durable.
9. Saves during a gesture ship only if the overlap test passes at 60 and 120 Hz. A failure means a redesign.

## Engine calls

| Call | Use |
| --- | --- |
| `load(project, keep)` | Returns the generation. `"session"` keeps the surviving selection, anchor and camera. `"fresh"` resets them |
| `applyRemote(expectedGeneration, patch)` | Installs a patch. Busy during a gesture, stale on a generation mismatch. No history, no `onCommit` |
| `endSession()` | Clears history on handoff |
| `setMode(mode)` | `loading` while a returning tab checks storage, `read-only` for a follower, `ready` for the owner, `closed` at the end |

## Owners

| Owner | Holds |
| --- | --- |
| Persistence spec | Transactions, heads, log slots, blocks, bridge, leases, collector, save rules above |
| Query spec | Keep the last success visible, marked stale, across a generation change of the same incarnation |
| UI spec | Read-only notice, Take over and Cancel, "Updating", "Editing moved to another tab", copyable drafts |

## Tests

| Test | Gate |
| --- | --- |
| Save during a drag | Drag frame p95 and input-to-paint within 0.5 ms of a drag with no save, at 60 and 120 Hz. Include a save already running at gesture start, and one with 500 paths over 64 KB that rewrite their blocks |
| Readers vs owner saves | Owner save p95 with 1 and 3 visible readers catching up from a 50k move stays within 50 ms of no readers. Count slot and block IO |
| Reader catch-up | Time and peak memory for a 50k patch and a 50k reload |
| Coherent reads | A random owner edit stream during chunked reads never installs a state that storage never held |
| Big path | Rename, move and point edits on a 2 MB path while a reader follows. No endless retry |
| Lifecycle | Freeze, resume, bfcache, discard and crash mid-save, with fault injection |
| Races | Two and three tabs racing for the lock and for takeover |
| Write counts | A header-only edit writes 3 records. A rewrite of b blocks writes b + 3 |
