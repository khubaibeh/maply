# Mappd

```mermaid
flowchart LR
  user([User])
  host["Cloudflare<br/>worker/"]

  subgraph tab["Browser tab"]
    shell["App shell<br/>src/App.ts, src/components"]
    views["Views<br/>src/queries"]
    stage["Stage<br/>src/stage"]
    raster[["Raster worker"]]
    engine["Engine<br/>src/engine"]
    persist["Persistence<br/>src/persistence"]
    transfer["Transfer<br/>src/transfer"]
  end

  db[("IndexedDB")]
  others["Other tabs"]
  files[/"Files"/]

  host -. serves .-> tab
  user --> shell
  user --> stage
  shell -- actions --> engine
  stage -- gestures --> engine
  engine --> views --> shell
  engine -- scene --> stage
  stage <-- tiles --> raster
  engine -- commits --> persist
  persist <--> db
  persist <-. hints .-> others
  files <--> transfer
  transfer <--> engine
  transfer --> persist
```

- [App shell](app.md)
- [Engine](engine.md)
- [Stage](stage.md)
- [Persistence](persistence.md)
- [Tabs](tabs.md)
- [Transfer](transfer.md)
