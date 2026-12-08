import { Component, Mount } from "@effect/ui"
import type { Html } from "@effect/ui/html"
import { Effect, Schema, Stream } from "effect"

export type Access = "edit" | "read"

type Shape = { readonly tag: "rect" | "path"; readonly attrs: Readonly<Record<string, string>> }

const tints = ["#f266a3", "#f07a3c", "#d48a12", "#2fa86a", "#1fa2b0", "#3d82f0", "#a35ee8"] as const

const bolt =
  "M19.9 218 C86 199.3 329.4 100.3 205.5 228 C81.6 355.7 44.2 457.1 98.3 384 C152.3 310.9 185.3 265.6 316.9 164 C448.5 62.4 204.4 98.9 116.8 154 C29.3 209.1 212.7 47.1 227.2 2.7 C241.7 -41.8 -46.2 236.6 19.9 218 Z"

const flap = "M512 327.7 H455.7 A128 128 0 0 0 327.7 455.7 V512 Z"

const tintOf = (project: string | null): string => {
  if (project === null) return tints[0]
  let hash = 2166136261
  for (let i = 0; i < project.length; i++) hash = Math.imul(hash ^ project.charCodeAt(i), 16777619)
  return tints[(hash >>> 0) % tints.length] ?? tints[0]
}

const shadow: Shape = {
  tag: "rect",
  attrs: { width: "512", height: "512", rx: "128", fill: "#000", "fill-opacity": "0.3", transform: "translate(14 26)" }
}

const sticker = (tint: string, access: Access): ReadonlyArray<Shape> => {
  const ink = access === "edit" ? "#fff" : tint
  return [
    { tag: "rect", attrs: { width: "512", height: "512", rx: "128", fill: "#fff" } },
    {
      tag: "rect",
      attrs: access === "edit"
        ? { x: "38", y: "38", width: "436", height: "436", rx: "90", fill: tint }
        : { x: "38", y: "38", width: "436", height: "436", rx: "90", fill: tint, "fill-opacity": "0.28" }
    },
    {
      tag: "path",
      attrs: {
        transform: "translate(112.7 96.5) scale(0.7848)",
        d: bolt,
        fill: ink,
        stroke: ink,
        "stroke-width": "43.4",
        "stroke-linejoin": "round",
        "fill-rule": "evenodd"
      }
    }
  ]
}

const markup = (shapes: ReadonlyArray<Shape>): string =>
  shapes.map(({ attrs, tag }) => `<${tag} ${Object.entries(attrs).map(([k, v]) => `${k}="${v}"`).join(" ")}/>`).join("")

const draw = <M>(h: Html.H<M>, { attrs, tag }: Shape) => tag === "rect" ? h.rect.attrs(attrs) : h.path.attrs(attrs)

export const tabIcon = (project: string | null, access: Access): string =>
  `data:image/svg+xml,${
    encodeURIComponent(
      `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512"><g transform="translate(256 248) rotate(-8) scale(0.87) translate(-256 -256)">${
        markup([shadow, ...sticker(tintOf(project), access)])
      }</g></svg>`
    )
  }`

export const Sticker = <M>(h: Html.H<M>, project: string | null, access: Access) =>
  h.svg
    .class("group/brand brand-mark [display:block] w-[22px] h-[22px] overflow-visible")
    .attrs({ viewBox: "0 0 512 512", role: "img", "aria-label": "mappd" })
    .children(
      h.g.class("brand-turn [transform:rotate(-8deg)] [transform-origin:256px_256px] [transition:transform_var(--dur-pop)_var(--ease)] motion-reduce:[transition:none] group-hover/brand:[transform:translateY(-23px)_rotate(-2deg)_scale(1.08)]").children(
        draw(h, shadow).class("brand-shadow [clip-path:polygon(0_0,100%_0,100%_100%,100%_100%,0_100%)] [transition:clip-path_var(--dur-pop)_var(--ease),transform_var(--dur-pop)_var(--ease),opacity_var(--dur-pop)_var(--ease)] motion-reduce:[transition:none] group-hover/brand:[clip-path:polygon(0_0,100%_0,100%_64%,64%_100%,0_100%)] group-hover/brand:[transform:translate(24px,58px)] group-hover/brand:opacity-80"),
        h.g.class("brand-face [clip-path:polygon(0_0,100%_0,100%_100%,100%_100%,0_100%)] [transition:clip-path_var(--dur-pop)_var(--ease),transform_var(--dur-pop)_var(--ease),opacity_var(--dur-pop)_var(--ease)] motion-reduce:[transition:none] group-hover/brand:[clip-path:polygon(0_0,100%_0,100%_64%,64%_100%,0_100%)]").children(sticker(tintOf(project), access).map((shape) => draw(h, shape))),
        h.path.class("brand-flap [transform:scale(0)] [transform-origin:512px_512px] [transition:transform_var(--dur-pop)_var(--ease)] motion-reduce:[transition:none] group-hover/brand:[transform:scale(1)]").attrs({ d: flap, fill: "#ececec" })
      )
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
