# mappd-projects-dialog

`mappd-projects-dialog` is the "All projects" dialog. It ports web `components/projects/ProjectsDialog.ts` and `components/projects/projects.ts`.

## Modules

| Module | Owns | Web |
| --- | --- | --- |
| `dialog` | `ProjectsDialog` state, the `Host` trait, `DialogEvent`, and the flows: open, close, search, rename, delete. | `ProjectsDialog.ts` state and handlers |
| `rows` | Row order, the live name of the open project, search, and the count, shape and age text. | `projects.ts` |
| `view` | `view(host)`: the list view and the delete confirm, inside a `mappd-ui` `Dialog`. | `ProjectsDialog.ts` render |

## Host

The app implements `Host`. It gives the dialog state, theme, clock, the open project, the read-only flag and the store calls `projects`, `rename` and `delete`. The dialog never opens a project itself. It closes and leaves a `DialogEvent` for the app in `take_events`:

- `RequestedClose`, `RequestedOpen(id)`, `RequestedNew`, `RequestedOpenFile`: the user asked for it.
- `DeletedOpenProject(name)`: the open project is gone. The app picks the next project, as web `reopenAfterDelete` does.
- `Noticed { text, tone }`: a toast for a rename or delete.

`open_all` opens the list. `open_delete` opens the confirm for the open project only.

## Differences from web

- The confirm text says "from this computer" in place of the web "from this browser". The user approved this change.
- `Clock::offset_ms` gives the local date for ages past one day. The host reads it from the system, so the crate needs no time zone data.
- The store always counts shapes, so the "Shapes not counted yet" text has no use here.

## Tests

`tests/all`: the row helpers, the flows against an in-memory host, and the view in a headless `Runtime`.
