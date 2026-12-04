# Engine

## Parts

```mermaid
flowchart LR
  actions["Panel actions"] --> gate{"Access gate"}
  gestures["Stage gestures"] --> gate
  gate --> commands["Commands"]

  subgraph state["Engine state"]
    doc[("Document<br/>elements, name grid")]
    idx[("Indexes<br/>names, picks, snaps")]
    his[("History<br/>undo, redo")]
    ses[("Session<br/>selection, camera, preview")]
  end

  commands --> state
  state --> pub["Publisher"]
  pub --> views["Views"]
  pub --> stage["Stage"]
  pub --> persist["Persistence"]
```

## One edit

```mermaid
flowchart LR
  gate{"Allowed?"} -->|no| rejected["Rejected"]
  gate -->|yes| plan["Plan"]
  plan -->|no change| nothing["Nothing"]
  plan --> apply["Apply to document"]
  apply --> index["Update indexes"]
  index --> history["Record undo step"]
  history --> publish["Publish"]
```

## A drag

```mermaid
sequenceDiagram
  participant S as Stage
  participant E as Engine
  S->>E: start
  loop each frame
    S->>E: move
    Note over E: preview only
  end
  alt release
    S->>E: commit
    Note over E: one edit, one undo step
  else Escape
    S->>E: cancel
    Note over E: no change
  end
```

## Modes

```mermaid
stateDiagram-v2
  state "loading" as loading
  state "ready" as ready
  state "read-only" as readonly
  state "closed" as closed
  [*] --> loading
  loading --> ready: owns the project
  loading --> readonly: another tab owns it
  readonly --> ready: take over
  ready --> readonly: hand off
  readonly --> loading: back in view
  ready --> closed
  readonly --> closed
  closed --> [*]
```
