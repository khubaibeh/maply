# Stage

## Threads

```mermaid
flowchart LR
  engine["Engine"]

  subgraph main["Main thread"]
    input["Pointer and keys"] --> frame["Frame loop"]
    tiles[("Tile cache")] --> frame
    layers[("Drag layers")] --> frame
    frame --> screen["Screen"]
  end

  subgraph worker["Raster worker"]
    mirror[("Scene copy")] --> draw["Draw tiles and layers"]
  end

  frame -- gestures --> engine
  engine -- scene changes --> mirror
  draw -- bitmaps --> tiles
  draw -- bitmaps --> layers
  draw -- built indexes --> engine
```

## A drag

```mermaid
sequenceDiagram
  participant M as Main thread
  participant E as Engine
  participant W as Raster worker
  M->>W: selection changed
  W-->>M: drag layers
  loop each frame
    M->>E: move
    M->>M: shift the layers
  end
  M->>E: commit
  E-->>W: scene change
  W-->>M: fresh tiles
  M->>M: swap layers for tiles
```
