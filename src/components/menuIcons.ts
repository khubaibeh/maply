import type { Html } from "@effect/ui/html"
import { menuCheck } from "../ui/styles.ts"
import { Icon, type IconName } from "./Icon.ts"

const icons: Readonly<Record<string, IconName>> = {
  cut: "scissors",
  copy: "copy",
  paste: "clipboard",
  duplicate: "duplicate",
  delete: "trash",
  front: "front",
  forward: "forward",
  backward: "backward",
  back: "back",
  rotateRight: "rotate",
  rotateLeft: "rotateBack",
  resetRotation: "replace",
  zoom: "fit",
  reveal: "crosshair",
  focus: "crosshair",
  selectAll: "listChecks",
  selectType: "shapes",
  fit: "fit",
  editPoints: "path",
  done: "done",
  copyPath: "copy",
  cutPath: "scissors",
  duplicatePath: "duplicate",
  deleteFit: "trash",
  rename: "pencil",
  fixNames: "wand",
  assignKeys: "link",
  "pt-add": "plus",
  "pt-curve": "path",
  "pt-retract": "minimize",
  "pt-pull-in": "moveLeft",
  "pt-pull-out": "moveRight",
  "pt-open": "scissors",
  "pt-join": "link",
  "pt-close": "circleDashed",
  "pt-continue": "path",
  "pt-delete-segments": "scissors",
  "pt-delete": "trash"
}

export const dangerItems: ReadonlySet<string> = new Set(["delete", "deleteFit", "pt-delete"])

export const menuIcon = (item: string, label: string): IconName | null =>
  item === "lock"
    ? label === "Unlock" ? "unlock" : "lock"
    : item === "hide"
    ? label === "Show" ? "eye" : "eyeOff"
    : item === "bindable"
    ? label === "Make bindable" ? "link" : "unlink"
    : icons[item] ?? null

export const MenuGlyph = <M>(h: Html.H<M>, item: string, label: string) => {
  const icon = menuIcon(item, label)
  return icon === null ? h.span.class(menuCheck()).attr("aria-hidden", "true") : Icon(h, icon)
}
