# Transfer

## In and out

```mermaid
flowchart LR
  app(("Mappd"))
  mappd[/".mappd file"/]
  svg[/"SVG"/]
  grid[/"CSV, TSV, Excel"/]
  csv[/"CSV"/]
  clip[/"Clipboard"/]

  app -- download --> mappd
  mappd -- open --> app
  app -- export --> svg
  svg -- "import, Mappd SVG only" --> app
  grid -- import names --> app
  app -- names and mapping --> csv
  app <-- copy and paste --> clip
```

## .mappd file

```mermaid
flowchart LR
  zip[".mappd zip"] --> json["mappd.json<br/>project, canvas, grid"]
  zip --> lines["elements.jsonl<br/>one shape per line"]
  zip --> assets["assets/<br/>images by hash"]
```

## Names import

```mermaid
flowchart LR
  pick["Pick, drop or paste"] --> read["Read in worker"]
  read --> preview["Preview<br/>header, key column"]
  preview --> mode{"Replace or merge"}
  mode --> apply["Apply as one undo step"]
```
