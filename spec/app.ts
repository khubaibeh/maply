import { Module } from "./modules/_decorators.ts"
import type { EngineClient } from "./modules/engine/engine.ts"
import type { ProjectControllerClient } from "./modules/project/project.ts"
import type { StageClient } from "./modules/stage/stage.ts"

export class App {
  @Module
  static TopStrip(project: ProjectControllerClient, engine: EngineClient) {
    return ["Project name", "Project menu", "Undo", "Redo", "Lock notice", "Take over", "Save as new", "Reload", "Help", "Theme"]
  }

  @Module
  static LeftPanel(engine: EngineClient) {
    return ["Head row", "Search", "Type filter", "Issues", "Element list"]
  }

  @Module
  static Stage(stage: StageClient, engine: EngineClient) {
    return ["Canvas", "Overlay", "Image toolbar", "Updating mark"]
  }

  @Module
  static ToolRail(engine: EngineClient) {
    return ["Select", "Hand", "Rect", "Circle", "Path", "Text", "Image"]
  }

  @Module
  static RightPanel(engine: EngineClient) {
    return ["Canvas", "Selection", "Align", "Fields", "Swatches"]
  }

  @Module
  static BottomStrip(project: ProjectControllerClient, engine: EngineClient) {
    return ["Zoom", "Cursor", "Counts", "Snap", "Save status"]
  }

  @Module
  static NameGrid(engine: EngineClient) {
    return ["Headers", "Cells", "Filters", "Import", "Export", "Assign names"]
  }
}
