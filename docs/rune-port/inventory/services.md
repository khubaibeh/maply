# Effect services and layers

Paths are under `apps/web/src/`. The app uses Effect 4 `Context.Service` and `@effect/ui` `Command.Service` (async message producers) and `Query.StreamService` (live reads).

## SVC-01 Layer graph

`main.ts:13`:

```
Main = mergeAll(
  watchKeyCodes(window),
  watchInputKind(window),
  fork(recordVisit),
  BrowserHost.mount(App, props, #app)  + DevTools in dev only
)
```

`root.ts:41`:

```
services = mergeAll(Persistence.layer, EngineActions.layer)
  provideMerge mergeAll(
    Database.layerWith({ factory: indexedDB, name: "mappd", blocked: blockedNotice }),
    EngineInstance.layer,
    PointerFeed.layer,
    ClipboardStore.layer)

appLayer = mergeAll(app commands..., ...viewLayers) provideMerge services
App = Component.provide(AppNoDeps, [appLayer], onFailure → FailedOpenWorkspace)
```

Setup failure maps to `setupText.locks` when Web Locks are missing, else `setupText.storage` (`root.ts:69`).

## SVC-02 Core services

| ID | Service | Key | Value | Source |
|---|---|---|---|---|
| SVC-02a | Database | `mappd/Database` | IDBDatabase (PER-02) | `persistence/service.ts:84` |
| SVC-02b | Persistence | `mappd/Persistence` | PersistenceClient (PER-12) | `persistence/service.ts:384` |
| SVC-02c | EngineInstance | `mappd/EngineInstance` | EngineCore; ids from a random base36 prefix; clock in ms; closes on release | `engine/service.ts:6` |
| SVC-02d | EngineActions | `mappd/EngineActions` | runner of EngineAction against the core | `components/engineAction.ts:14` |
| SVC-02e | PointerFeed | `mappd/PointerFeed` | last world pointer for the status readout | `stage/input/pointer.ts:25` |
| SVC-02f | ClipboardStore | `mappd/Clipboard` | in-app clip and asset cache | `stage/input/clipboard.ts:414` |
| SVC-02g | ImportStage | `names/ImportStage` | staged import table `{id, table}` | `components/names/importCommands.ts:17` |

## SVC-03 Commands (Command.Service)

Mode `switch` cancels the running call when a new one starts.

| ID | Command | Args | Result | Mode | Source |
|---|---|---|---|---|---|
| SVC-03a | OpenWorkspace | fresh (blank, demo, copy, starry-night or null), project | SucceededOpenWorkspace, KeptOpenProject, FailedOpenWorkspace | switch | `App.ts:127` |
| SVC-03b | OpenFile | file, token | SucceededOpenFile, FailedOpenFile, LostOpenProject | switch | `App.ts:150` |
| SVC-03c | RunAppAction | action | none | | `App.ts:182` |
| SVC-03d | ApplyTheme | theme | sets `html[data-theme]`, writes `mappd:theme` | | `App.ts:192` |
| SVC-03e | SavePanel | open | writes `mappd:panel` = "closed" or removes it | | `App.ts:205` |
| SVC-03f | WaitBeforeDismissal | id | CompletedWaitBeforeDismissal after 4 s | | `App.ts:213` |
| SVC-03g | HoldBoot | | HeldBoot after 500 ms | | `App.ts:223` |
| SVC-03h | TakeOver | | CompletedTakeOver | switch | `App.ts:229` |
| SVC-03i | CancelTakeover | | none | | `App.ts:244` |
| SVC-03j | CheckExportNames | | CheckedExportNames with id problem names | | `App.ts:251` |
| SVC-03k | SaveNow | | CompletedSave | switch | `App.ts:264` |
| SVC-03l | FocusSearch | screen | focuses list or grid search | | `App.ts:279` |
| SVC-03m | ReloadPage | | `location.reload()` | | `App.ts:291` |
| SVC-03n | RunStripAction | | bottom strip actions | | `components/BottomStrip.ts:33` |
| SVC-03o | RunTopStripAction | | top strip actions | | `components/TopStrip.ts:56` |
| SVC-03p | RunListAction, ExportNames | | list actions, CSV export | | `components/panels/LeftPanel.ts:35`, `:44` |
| SVC-03q | RunPanelAction, FocusStage | | properties panel actions | | `components/panels/RightPanel.ts:17`, `:27` |
| SVC-03r | RunKeysAction | | assign keys panel | | `components/panels/AssignKeys.ts:10` |
| SVC-03s | PickScreenColor | | EyeDropper | | `components/panels/ColorPicker.ts:53` |
| SVC-03t | RunProjectOp | | rename, delete projects | | `components/projects/ProjectsDialog.ts:102` |
| SVC-03u | RunNamesAction, DownloadMapping, RunGridOp | | names screen actions | | `components/names/NamesView.ts:98`, `:107`, `:128` |
| SVC-03v | ReadImport, PreviewImport, ApplyImport | | grid import steps | | `components/names/importCommands.ts:89`, `:166`, `:202` |

## SVC-04 Queries (Query.StreamService)

Each query follows engine topics through `core.onFrame(mask)` with a sliding buffer of 1 (`queries/views.ts:150`). Persistence queries follow `persistence.onStatus`.

| ID | Query | Topics | TTL | Output | Source |
|---|---|---|---|---|---|
| SVC-04a | DocView | doc, access, grid, selection | 10 s | DocInfo | `queries/views.ts:279` |
| SVC-04b | SelectionView | selection, summary, doc, access | 10 s | SelectionInfo | `queries/views.ts:290` |
| SVC-04c | PointsView | points, doc, access | 10 s | PointsInfo | `queries/views.ts:301` |
| SVC-04d | ZoomView | camera | 10 s | `{zoom}` | `queries/views.ts:311` |
| SVC-04e | ElementRows | rows, selection, doc, grid | 0 | RowsPage (64 per page) | `queries/views.ts:324` |
| SVC-04f | SelectedRowView | | | `{revision, index, errors, size}` | `queries/views.ts:363` |
| SVC-04g | NameSuggestion | | | `{name}` | `queries/views.ts:382` |
| SVC-04h | KeySuggestions | | | up to 8 keys | `queries/views.ts:403` |
| SVC-04i | KeyPlanView | | | KeyPlanInfo | `queries/views.ts:451` |
| SVC-04j | GridInfoView | | | GridInfo | `queries/views.ts:496` |
| SVC-04k | GridRows | | | GridPage | `queries/views.ts:559` |
| SVC-04l | BindingView | | | BindingInfo | `queries/views.ts:621` |
| SVC-04m | SaveView | persistence status | 10 s | SaveState | `queries/views.ts:658` |
| SVC-04n | ProjectView | persistence status | 10 s | `{lock, updating, id}` | `queries/views.ts:699` |
| SVC-04o | ProjectList | | | recent projects | `components/TopStrip.ts:39` |
| SVC-04p | AllProjects | | | all projects | `components/projects/ProjectsDialog.ts:41` |

SaveState (`queries/views.ts:146`): none, saved, saving, unsaved, read-only, failed. Rules (`queries/views.ts:649`):

1. No project gives none.
2. A tab that does not own the project gives read-only.
3. A save in flight gives saving.
4. A failed last save with dirty state gives failed.
5. Else dirty gives unsaved, clean gives saved.

LockState (`queries/views.ts:194`): owner, reader, behind, waiting, moved, removed, closed, none. Tab kinds map to it: owner or handing-off → owner; taking-over → waiting; follower → behind, moved or reader.

## SVC-05 Mounts

`Mount.make` and `Mount.makeStream` attach DOM code to view nodes:

- DrawStage (`stage/DrawStage.ts:128`)
- ShowCursor (`stage/input/pointer.ts:35`)
- Placement mounts and popovers (`components/mounts.ts`, SCR-18)
- Tips (`components/Tips.ts`, SCR-16)

## SVC-06 Test harness services

These are not user-facing. `harness/stages.ts` defines Host, Probes and Stages for the perf harness page.
