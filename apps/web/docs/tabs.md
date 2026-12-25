# Tabs

## Roles

```mermaid
flowchart LR
  owner["Owner tab<br/>edits and saves"] -- saves --> db[("IndexedDB")]
  owner -. saved hint .-> readers["Read-only tabs"]
  db -- catch up --> readers
  readers -- take over --> owner
```

## Takeover

```mermaid
sequenceDiagram
  participant R as Read-only tab
  participant O as Owner tab
  participant DB as IndexedDB
  R->>O: take over
  O->>O: go read-only
  O->>DB: final save
  alt save ok
    O-->>R: released
    R->>DB: load fresh
    R->>R: start editing
  else save failed
    O-->>R: failed
    Note over O: stays owner
  end
```

## Catch up

```mermaid
flowchart TD
  trigger["Hint or tab back in view"] --> head{"Storage newer?"}
  head -->|no| done["Done"]
  head -->|project gone| closed["Closed, offer save as new"]
  head -->|yes| patch{"Can patch?"}
  patch -->|yes| apply["Apply patch"]
  patch -->|no| reload["Reload from storage"]
```
