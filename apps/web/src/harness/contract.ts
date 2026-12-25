import { Schema } from "effect"
import { Rpc, RpcGroup, type RpcMessage } from "effect/rpc"

export interface Bridge {
  harnessRequest: (message: RpcMessage.FromClientEncoded) => void
  harnessReply: (message: RpcMessage.FromServerEncoded) => Promise<void>
}

export class NoStage extends Schema.TaggedError<NoStage>()("NoStage", {}) {}

export class NoElement extends Schema.TaggedError<NoElement>()("NoElement", { id: Schema.String }) {}

export class WaitTimeout extends Schema.TaggedError<WaitTimeout>()("WaitTimeout", { ms: Schema.Number }) {}

export class NotRecording extends Schema.TaggedError<NotRecording>()("NotRecording", { probe: Schema.String }) {}

export const Point = Schema.Struct({ x: Schema.Number, y: Schema.Number })

export type Point = typeof Point.Type

export const Corners = Schema.Struct({ x0: Schema.Number, y0: Schema.Number, x1: Schema.Number, y1: Schema.Number })

export type Corners = typeof Corners.Type

export const Grab = Schema.Struct({ count: Schema.Number, x: Schema.Number, y: Schema.Number })

export type Grab = typeof Grab.Type

export const TurnZone = Schema.Struct({ x: Schema.Number, y: Schema.Number, cx: Schema.Number, cy: Schema.Number })

export type TurnZone = typeof TurnZone.Type

const Shown = Schema.Literals(["tiles", "split", "moved", "live", "layer", "lifted"])

const SaveKind = Schema.Literals(["saved", "fenced", "failed"])

const Durations = Schema.Array(Schema.Number)

export const DragFrame = Schema.Struct({ moving: Schema.Boolean, shown: Shown })

export type DragFrame = typeof DragFrame.Type

export const TurnFrame = Schema.Struct({ moving: Schema.Boolean, turned: Schema.Boolean, shown: Shown, outline: Schema.Boolean })

export type TurnFrame = typeof TurnFrame.Type

const Seeded = { count: Schema.Number, seed: Schema.Number }

const Within = { timeoutMs: Schema.Number }

const Named = { id: Schema.String }

const Base = { ...Named, name: Schema.String, orderKey: Schema.String, locked: Schema.Boolean, visible: Schema.Boolean }

const Area = { x: Schema.Number, y: Schema.Number, width: Schema.Number, height: Schema.Number }

const Paint = { fill: Schema.String, stroke: Schema.String, strokeWidth: Schema.Number }

const Turned = Schema.optionalKey(Schema.Number)

export const Shape = Schema.Union([
  Schema.Struct({ type: Schema.Literal("rect"), ...Base, ...Area, rotation: Turned, ...Paint, bindable: Schema.Boolean }),
  Schema.Struct({
    type: Schema.Literal("circle"),
    ...Base,
    cx: Schema.Number,
    cy: Schema.Number,
    r: Schema.Number,
    ...Paint,
    bindable: Schema.Boolean
  }),
  Schema.Struct({
    type: Schema.Literal("text"),
    ...Base,
    ...Area,
    rotation: Turned,
    text: Schema.String,
    fontSize: Schema.Number,
    fill: Schema.String,
    bindable: Schema.Literal(false)
  })
])

export type Shape = typeof Shape.Type

export const Frame = Schema.Struct({ ...Area, color: Schema.String })

export type Frame = typeof Frame.Type

const Created = Schema.Struct({
  id: Schema.String,
  total: Schema.Number,
  last: Schema.NullOr(SaveKind),
  longTasks: Durations
})

const Saved = Schema.Struct({
  ms: Schema.Number,
  kind: Schema.NullOr(SaveKind),
  records: Schema.Number,
  longTasks: Durations
})

const Opened = Schema.Struct({
  kind: Schema.Literals(["opened", "removed", "corrupt"]),
  openMs: Schema.Number,
  firstPaint: Schema.Number,
  wait: Schema.Number,
  mode: Schema.Literals(["worker", "main"]),
  marks: Schema.Struct({ mirror: Schema.optionalKey(Schema.Number), tile: Schema.optionalKey(Schema.Number) })
})

const Transfer = Schema.Struct({
  projectBytes: Schema.Number,
  projectWrite: Schema.Number,
  projectRead: Schema.Number,
  svgBytes: Schema.Number,
  svgWrite: Schema.Number,
  svgRead: Schema.Number,
  same: Schema.Boolean
})

const Release = Schema.Struct({
  releaseToShown: Schema.Number,
  exactAfter: Schema.Number,
  plan: Schema.Literals(["none", "all", "lift"]),
  lags: Durations,
  frameGaps: Durations,
  maxCompose: Schema.Number,
  longTasks: Durations,
  revision: Schema.Number
})

const Put = Schema.Struct({ chunks: Schema.Number, last: Schema.String })

const Puts = Schema.Struct({ seen: Schema.Array(Put), ...Put.fields })

export type Puts = typeof Puts.Type

export const Harness = RpcGroup.make(
  Rpc.make("clear"),
  Rpc.make("create", { payload: Seeded, success: Created }),
  Rpc.make("moveSave", { success: Saved }),
  Rpc.make("open", { payload: Named, success: Opened }),
  Rpc.make("transfer", { payload: Seeded, success: Transfer }),
  Rpc.make("svgMatch", { success: Schema.Struct({ off: Schema.Number, ink: Schema.Number }) }),
  Rpc.make("load", { payload: { shapes: Schema.Array(Shape), canvas: Frame }, success: Schema.Number }),
  Rpc.make("bigPath", {
    payload: { knots: Schema.Number, tall: Schema.Number },
    success: Schema.Struct({ zoom: Schema.Number, active: Schema.Boolean })
  }),
  Rpc.make("zoomTo", { payload: { zoom: Schema.Number, ...Point.fields }, success: Schema.Number, error: NoStage }),
  Rpc.make("settle", { payload: Within, success: Schema.Number, error: Schema.Union([NoStage, WaitTimeout]) }),
  Rpc.make("layersReady", { payload: Within, success: Schema.Number, error: NoStage }),
  Rpc.make("frame"),
  Rpc.make("frameCount", { success: Schema.Number, error: NoStage }),
  Rpc.make("composes", { success: Durations }),
  Rpc.make("resetProbes", { error: NoStage }),
  Rpc.make("afterRelease", { payload: Within, success: Release, error: NoStage }),
  Rpc.make("revision", { success: Schema.Number }),
  Rpc.make("selected", { success: Schema.Number }),
  Rpc.make("select", { payload: { ids: Schema.Array(Schema.String) } }),
  Rpc.make("clearSelection"),
  Rpc.make("selectScattered", { payload: Seeded, success: Schema.NullOr(Grab) }),
  Rpc.make("selectAll", { success: Schema.NullOr(Point) }),
  Rpc.make("turnZone", { success: Schema.NullOr(TurnZone), error: NoStage }),
  Rpc.make("screenOf", { payload: Point, success: Point }),
  Rpc.make("undo"),
  Rpc.make("exitPoints"),
  Rpc.make("canvasWidth", { success: Schema.Number }),
  Rpc.make("history", { success: Schema.Struct({ undo: Schema.Number, redo: Schema.Number }) }),
  Rpc.make("position", { payload: Named, success: Point, error: NoElement }),
  Rpc.make("textOf", { payload: Named, success: Schema.String, error: NoElement }),
  Rpc.make("ink", { payload: { box: Corners, color: Schema.String }, success: Schema.Number, error: NoStage }),
  Rpc.make("recordDrag", { error: NoStage }),
  Rpc.make("dragFrames", { success: Schema.Array(DragFrame), error: NotRecording }),
  Rpc.make("recordTurn", { error: NoStage }),
  Rpc.make("turnFrames", { success: Schema.Array(TurnFrame), error: NotRecording }),
  Rpc.make("recordBlank", { error: NoStage }),
  Rpc.make("blankCells", { success: Schema.Array(Schema.Number), error: NotRecording }),
  Rpc.make("recordCoverage", { error: NoStage }),
  Rpc.make("coverage", { success: Schema.Array(Schema.Array(Schema.String)), error: NotRecording }),
  Rpc.make("recordPuts", { payload: Named, error: NoStage }),
  Rpc.make("puts", { success: Puts, error: NotRecording }),
  Rpc.make("holdLiftTiles", { error: NoStage }),
  Rpc.make("releaseLiftTiles", { error: NotRecording })
)
