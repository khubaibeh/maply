import type { ElementType } from "../../domain/model.ts"
import type { IconName } from "../Icon.ts"

export const kindIcons: Record<ElementType, IconName> = {
  rect: "rect",
  circle: "circle",
  path: "path",
  text: "text",
  image: "image"
}

export const kindNames: Record<ElementType, string> = {
  rect: "Rectangle",
  circle: "Circle",
  path: "Path",
  text: "Text",
  image: "Image"
}
