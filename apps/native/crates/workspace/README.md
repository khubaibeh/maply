# mappd-workspace

`mappd-workspace` picks, opens and installs projects. It ports web `persistence/workspace.ts` and `persistence/install.ts`, and the load notice text from `ui/text.ts`.

## Modules

| Module | Owns | Web |
| --- | --- | --- |
| `codec` | The record layout of a document in the store: one record per element (order key, newline, shape JSON from `encode_shape`), grid rows in blocks of 256, and a meta head with the canvas and grid headers. `decode` reads it back and normalizes the grid. | `persistence/format/*` |
| `workspace` | `pick(store, current, Fresh, project, picks)`: blank, demo, copy, Starry Night or resume. `adopt` stores an opened project file with its images and camera. | `workspace.ts` `makeWorkspace`, `adoptProject` |
| `install` | `Install`: prepare, step and install a document into an `Engine`, up to 4 tries, then move the camera. | `install.ts` `prepareLoad`, `install` |
| `notice` | The repair, name and grid notice text. Counts use `mappd_model::text::grouped`. | `ui/text.ts` |

## Picks

- Blank: the next free `Untitled`, `Untitled 2`, and so on, from the store catalog.
- Demo: `Demo 50,000`, 50,000 shapes on a 10,000 by 10,000 canvas, seeded by the clock in ms modulo 1000.
- Copy: the store copies the saved project as `<name> copy`.
- Starry Night: reopen the saved demo project, or build it from `starry-night.bin`. When the build fails, resume the last project and add `DEMO_FAILED_TEXT`.
- None: resume the given project, else the last one, else the newest, else a new blank project.

Fresh picks return no view, so the app shows the home view.

## Tests

`tests/all`: notice text, installs against `mappd-fake-engine`, and picks against a store in a temp folder.
