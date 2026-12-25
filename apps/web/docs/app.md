# App shell

## Layout

```mermaid
block-beta
  columns 4
  top["Top strip<br/>project menu, Canvas / Names, undo, panel toggle"]:4
  left["Left panel<br/>element list"]
  block:middle:2
    columns 3
    stage["Stage card or Names view"]:2
    rail["Tool rail"]
  end
  right["Right panel<br/>properties, can hide"]
  bottom["Bottom strip<br/>status, zoom"]:4
```

## Data flow

```mermaid
flowchart LR
  engine["Engine"] -- topics --> views["Views"]
  views -- reads --> ui["Panels and strips"]
  ui -- actions --> engine
```

## Features

```mermaid
mindmap
  root((Mappd))
    Canvas
      Select and move
      Rect, circle, text
      Pen paths
      Colors and opacity
      Images and crop
      Point editing
      Rotate
    Element list
      Search and filter
      Drag to restack
      Rename
      Assign keys
    Names view
      Key grid
      Missing, bound, conflict
      Import CSV or Excel
      Download mapping
    Projects
      New, rename, delete
      Open and download
      Import and export SVG
      Demos
```
