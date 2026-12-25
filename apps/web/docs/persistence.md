# Persistence

## Save

```mermaid
sequenceDiagram
  participant E as Engine
  participant P as Persistence
  participant DB as IndexedDB
  participant T as Other tabs
  E->>P: commit
  Note over P: mark changed pages
  Note over P: wait for a quiet moment
  P->>DB: write changed pages
  DB-->>P: done
  P-)T: saved hint
```

## Load

```mermaid
flowchart LR
  db[("IndexedDB")] --> read["Read records"]
  read --> check{"Valid?"}
  check -->|no| reject["Reject"]
  check -->|yes| prepare["Prepare document"]
  prepare --> build["Worker builds index"]
  build --> install["Install in engine"]
```

## Records

```mermaid
flowchart TB
  project(("Project")) --> head["Head"]
  project --> meta["Meta<br/>name, canvas, camera"]
  project --> pages["Element pages"]
  project --> payload["Payload pages<br/>paths, long text"]
  project --> log["Change log"]
  project --> grid["Grid blocks"]
  pages -.-> blobs[("Image blobs")]
```
