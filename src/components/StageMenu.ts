import { Mount } from "@effect/ui"
import type { Html } from "@effect/ui/html"
import { EngineAction } from "./engineAction.ts"
import type { PointsInfo } from "../queries/views.ts"
import { altKey, deleteKey, modKey, shiftKey } from "../ui/keys.ts"
import { TrackStageMenu } from "./mounts.ts"
import { Icon } from "./Icon.ts"
import { KeyChips } from "./KeyChips.ts"
import { menuCheck, menuItem, menuPopup, type Parts } from "../ui/styles.ts"

const stageItem: Parts = {
  w: "w-full",
  border: "border-0",
  bg: "bg-transparent",
  font: "[font:inherit]",
  align: "text-left",
  cur: "cursor-default",
  hov: "hover:not-disabled:bg-hover focus-visible:bg-hover",
  stageDisabled: "disabled:text-faint disabled:[&_.icon]:text-faint",
}
import { dangerItems, MenuGlyph } from "./menuIcons.ts"

export const menuActions: Record<string, EngineAction> = {
  cut: EngineAction.Cut(),
  copy: EngineAction.Copy(),
  duplicate: EngineAction.Duplicate(),
  delete: EngineAction.Remove(),
  front: EngineAction.Reorder({ where: "front" }),
  forward: EngineAction.Reorder({ where: "forward" }),
  backward: EngineAction.Reorder({ where: "backward" }),
  back: EngineAction.Reorder({ where: "back" }),
  selectAll: EngineAction.SelectAll(),
  selectType: EngineAction.SelectSame({ by: "type" }),
  rotateRight: EngineAction.Rotate({ by: 90, to: null, coalesce: null }),
  rotateLeft: EngineAction.Rotate({ by: -90, to: null, coalesce: null }),
  resetRotation: EngineAction.Rotate({ by: null, to: 0, coalesce: null }),
  editPoints: EngineAction.EnterPoints({ id: null }),
  done: EngineAction.ExitPoints(),
  copyPath: EngineAction.Copy(),
  cutPath: EngineAction.CutPath(),
  duplicatePath: EngineAction.DuplicatePath(),
  deleteFit: EngineAction.OpenFit(),
  "pt-corner": EngineAction.PointEdit({ name: "corner" }),
  "pt-smooth": EngineAction.PointEdit({ name: "smooth" }),
  "pt-symmetric": EngineAction.PointEdit({ name: "symmetric" }),
  "pt-add": EngineAction.PointEdit({ name: "add" }),
  "pt-curve": EngineAction.PointEdit({ name: "curve" }),
  "pt-straighten": EngineAction.PointEdit({ name: "straighten" }),
  "pt-retract": EngineAction.PointEdit({ name: "retract" }),
  "pt-pull-in": EngineAction.PointEdit({ name: "pull-in" }),
  "pt-pull-out": EngineAction.PointEdit({ name: "pull-out" }),
  "pt-open": EngineAction.PointEdit({ name: "open" }),
  "pt-join": EngineAction.PointEdit({ name: "join" }),
  "pt-close": EngineAction.PointEdit({ name: "close" }),
  "pt-delete-segments": EngineAction.PointEdit({ name: "delete-segments" }),
  "pt-delete": EngineAction.PointEdit({ name: "delete" })
}

interface MenuEntry {
  readonly item: string
  readonly label: string
  readonly keys: ReadonlyArray<string>
  readonly edits: boolean
  readonly reason?: string | null
  readonly checked?: boolean
}

const pointMenuShape: ReadonlyArray<ReadonlyArray<{ readonly name: keyof PointsInfo["disabled"]; readonly label: string; readonly keys: ReadonlyArray<string>; readonly always: boolean }>> = [
  [
    { name: "corner", label: "Make corner", keys: [], always: true },
    { name: "smooth", label: "Make smooth", keys: [], always: true },
    { name: "symmetric", label: "Make symmetric", keys: [], always: true }
  ],
  [
    { name: "add", label: "Add point", keys: [], always: false },
    { name: "curve", label: "Curve", keys: [], always: false },
    { name: "straighten", label: "Straighten", keys: [], always: false },
    { name: "retract", label: "Retract handles", keys: [], always: false },
    { name: "pull-in", label: "Pull in-handle", keys: [], always: false },
    { name: "pull-out", label: "Pull out-handle", keys: [], always: false },
    { name: "open", label: "Open path", keys: [], always: false },
    { name: "join", label: "Join", keys: [], always: false },
    { name: "close", label: "Close path", keys: [], always: false },
    { name: "continue", label: "Continue path", keys: [], always: false },
    { name: "delete-segments", label: "Delete segment", keys: [], always: false }
  ]
]

const pointDeleteShape: ReadonlyArray<{ readonly name: keyof PointsInfo["disabled"]; readonly label: string; readonly keys: ReadonlyArray<string>; readonly always: boolean }> = [
  { name: "delete", label: "Delete", keys: [deleteKey], always: true },
  { name: "delete-fit", label: "Delete and fit…", keys: [shiftKey, deleteKey], always: true }
]

const pointEntries = (points: PointsInfo, group: typeof pointDeleteShape): ReadonlyArray<MenuEntry> =>
  group
    .filter((entry) => entry.always || points.disabled[entry.name] === null)
    .map((entry) => ({
      item: entry.name === "delete-fit" ? "deleteFit" : `pt-${entry.name}`,
      label: entry.name === "open" && points.breaks ? "Break path" : entry.label,
      keys: entry.keys,
      edits: true,
      reason: points.disabled[entry.name],
      ...(entry.name === "corner" || entry.name === "smooth" || entry.name === "symmetric"
        ? { checked: points.mode === entry.name }
        : {})
    }))

const pointMenuGroups = (points: PointsInfo): ReadonlyArray<ReadonlyArray<MenuEntry>> => [
  ...pointMenuShape.map((group) => pointEntries(points, group)).filter((group) => group.length > 0),
  [
    { item: "copyPath", label: "Copy path", keys: [modKey, "C"], edits: false },
    { item: "cutPath", label: "Cut path", keys: [], edits: true },
    { item: "duplicatePath", label: "Duplicate path", keys: [], edits: true }
  ],
  pointEntries(points, pointDeleteShape),
  [{ item: "done", label: "Done", keys: ["Esc"], edits: false }]
]

const menuWidth = 256

export const StageMenu = <M>(
  h: Html.H<M>,
  at: { readonly x: number; readonly y: number; readonly width: number; readonly height: number },
  selected: {
    readonly size: number
    readonly types: ReadonlyArray<string>
    readonly fields: Readonly<Record<string, { readonly kind: string; readonly value?: unknown }>>
  } | null,
  points: PointsInfo | null,
  readOnly: boolean,
  pick: (item: string) => M,
  outside: M
) => {
  const size = selected?.size ?? 0
  const locked = selected?.fields["locked"]
  const isLocked = locked !== undefined && locked.kind === "same" && locked.value === true
  const hidden = selected?.fields["visible"]
  const isHidden = hidden !== undefined && hidden.kind === "same" && hidden.value === false
  const onePath = size === 1 && selected?.types.length === 1 && selected.types[0] === "path"
  const editPoints: ReadonlyArray<MenuEntry> = onePath
    ? [{
      item: "editPoints",
      label: "Edit points",
      keys: ["↵"],
      edits: true,
      reason: isLocked ? "Unlock the path first" : isHidden ? "Show the path first" : null
    }]
    : []
  const types = selected?.types ?? []
  const turns: ReadonlyArray<MenuEntry> = types.some((type) => type !== "circle")
    ? [
      { item: "rotateRight", label: "Rotate 90° right", keys: [shiftKey, "R"], edits: true },
      { item: "rotateLeft", label: "Rotate 90° left", keys: [altKey, shiftKey, "R"], edits: true },
      ...(types.some((type) => type === "rect" || type === "text" || type === "image")
        ? [{ item: "resetRotation", label: "Reset rotation", keys: [], edits: true }]
        : [])
    ]
    : []
  const groups: ReadonlyArray<ReadonlyArray<MenuEntry>> = points !== null
    ? pointMenuGroups(points)
    : size > 0
    ? [
      ...(editPoints.length > 0 ? [editPoints] : []),
      [
        { item: "cut", label: "Cut", keys: [modKey, "X"], edits: true },
        { item: "copy", label: "Copy", keys: [modKey, "C"], edits: false },
        { item: "paste", label: "Paste", keys: [modKey, "V"], edits: true },
        { item: "duplicate", label: "Duplicate", keys: [modKey, "D"], edits: true }
      ],
      [
        { item: "front", label: "Bring to front", keys: [modKey, "]"], edits: true },
        { item: "forward", label: "Bring forward", keys: ["]"], edits: true },
        { item: "backward", label: "Send backward", keys: ["["], edits: true },
        { item: "back", label: "Send to back", keys: [modKey, "["], edits: true }
      ],
      [
        ...turns,
        { item: "lock", label: isLocked ? "Unlock" : "Lock", keys: [shiftKey, modKey, "L"], edits: true },
        { item: "hide", label: "Hide", keys: [shiftKey, modKey, "H"], edits: true }
      ],
      [
        { item: "zoom", label: "Zoom to selection", keys: [shiftKey, "2"], edits: false },
        { item: "selectType", label: "Select same type", keys: [], edits: false },
        { item: "reveal", label: "Focus in sidebar", keys: [], edits: false }
      ],
      [{ item: "delete", label: "Delete", keys: [deleteKey], edits: true }]
    ]
    : [
      [
        { item: "paste", label: "Paste", keys: [modKey, "V"], edits: true },
        { item: "selectAll", label: "Select all", keys: [modKey, "A"], edits: false },
        { item: "fit", label: "Fit canvas", keys: [shiftKey, "1"], edits: false }
      ]
    ]
  const title = points !== null ? "Point" : size > 0 ? null : "Canvas"
  const items = groups.reduce((sum, group) => sum + group.length, 0)
  const tall = items * 28 + (groups.length - 1) * 9 + 10 + (title === null ? 0 : 24)
  const left = Math.max(8, Math.min(at.x, at.width - menuWidth - 8))
  const top = at.y + tall + 8 > at.height ? Math.max(8, at.y - tall) : at.y
  return h.div
    .class(menuPopup({ mark: "stage-menu", pos: "absolute z-30 flex flex-col w-64" }))
    .attrs({ role: "menu", "aria-label": "Canvas actions" })
    .onMount(TrackStageMenu().pipe(Mount.map(() => outside)))
    .style({ left: `${left}px`, top: `${top}px` })
    .children(
      title !== null && h.div.key("title").class("p-[6px_8px_4px] text-muted text-xs font-medium").attr("role", "presentation").children(title),
      groups.flatMap((group, index) => [
        ...(index > 0 ? [h.div.key(`sep${index}`).class("h-px my-1 -mx-1 bg-border").attr("role", "separator")] : []),
        ...group.map((entry) =>
          h.button
            .key(entry.item)
            .class(dangerItems.has(entry.item) ? menuItem({ danger: true }, stageItem) : menuItem({}, stageItem))
            .attrs({
              type: "button",
              role: entry.checked === undefined ? "menuitem" : "menuitemradio",
              ...(entry.checked === undefined ? {} : { "aria-checked": entry.checked ? "true" : "false" }),
              ...(entry.reason === undefined || entry.reason === null ? {} : { "data-tip": entry.reason, "data-tip-side": "left" })
            })
            .disabled((entry.edits && readOnly) || (entry.reason !== undefined && entry.reason !== null))
            .on("click", pick(entry.item))
            .children(
              entry.checked !== undefined
                ? h.span.class(menuCheck()).attr("aria-hidden", "true").children(entry.checked && Icon(h, "check"))
                : MenuGlyph(h, entry.item, entry.label),
              h.span(entry.label),
              KeyChips(h, entry.keys)
            )
        )
      ])
    )
}
