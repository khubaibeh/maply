import { Component, Mount } from "@effect/ui"
import { Effect, Schema, Stream } from "effect"

export type Access = "edit" | "read"

const tints = ["#f266a3", "#f07a3c", "#d48a12", "#2fa86a", "#1fa2b0", "#3d82f0", "#a35ee8"] as const

const bolt =
  "M19.9 218 C86 199.3 329.4 100.3 205.5 228 C81.6 355.7 44.2 457.1 98.3 384 C152.3 310.9 185.3 265.6 316.9 164 C448.5 62.4 204.4 98.9 116.8 154 C29.3 209.1 212.7 47.1 227.2 2.7 C241.7 -41.8 -46.2 236.6 19.9 218 Z"

export const tintOf = (project: string | null): string => {
  if (project === null) return tints[0]
  let hash = 2166136261
  for (let i = 0; i < project.length; i++) hash = Math.imul(hash ^ project.charCodeAt(i), 16777619)
  return tints[(hash >>> 0) % tints.length] ?? tints[0]
}

const boltIn = (fill: string): string =>
  `<path transform="translate(107.4 90.7) scale(0.8136)" d="${bolt}" fill="${fill}" stroke="${fill}" stroke-width="43.4" stroke-linejoin="round" fill-rule="evenodd"/>`

const sticker = (tint: string, access: Access): string =>
  `<rect width="512" height="512" rx="128" fill="#fff"/>` + (access === "edit"
    ? `<rect x="30" y="30" width="452" height="452" rx="100" fill="${tint}"/>${boltIn("#fff")}`
    : `<rect x="30" y="30" width="452" height="452" rx="100" fill="${tint}" fill-opacity="0.28"/>${boltIn(tint)}`)

const svgUri = (inner: string): string =>
  `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">${inner}</svg>`)}`

export const markIcon = (project: string | null, access: Access): string => svgUri(sticker(tintOf(project), access))

export const tabIcon = (project: string | null, access: Access): string =>
  svgUri(
    `<g transform="translate(256 248) rotate(-8) scale(0.87) translate(-256 -256)"><rect width="512" height="512" rx="128" fill="#000" fill-opacity="0.3" transform="translate(14 26)"/>${
      sticker(tintOf(project), access)
    }</g>`
  )

export const ShowTab = Mount.make(
  "ShowTab",
  { args: { title: Schema.String, icon: Schema.String } },
  (_node: HTMLElement, args, changes) => {
    const show = (tab: typeof args) =>
      Effect.sync(() => {
        document.title = tab.title
        const link = document.querySelector<HTMLLinkElement>("link[rel='icon']")
        if (link !== null && link.getAttribute("href") !== tab.icon) link.setAttribute("href", tab.icon)
      })
    return show(args).pipe(Effect.andThen(Stream.runForEach(changes, show)), Effect.as(Component.noop))
  }
)
