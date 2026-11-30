import { describe, expect, it } from "vitest"
import type { Element } from "../../domain/model.ts"
import { imageKeep, imagesFit } from "./mainImages.ts"

const image = (i: number, asset: string | null): Element => ({
  id: `i${i}`,
  name: `image_${i}`,
  orderKey: `a${i}`,
  locked: false,
  visible: true,
  type: "image",
  x: 0,
  y: 0,
  width: 10,
  height: 10,
  assetId: asset,
  crop: { x: 0, y: 0, width: 1, height: 1 },
  bindable: false
})

describe("imagesFit", () => {
  it("lets a live set use only as many images as the cache keeps", () => {
    const fits = Array.from({ length: imageKeep }, (_, i) => image(i, `a${i}`))
    expect(imagesFit(fits)).toBe(true)
    expect(imagesFit([...fits, image(99, "a99")])).toBe(false)
  })

  it("counts each image once, however many elements show it", () => {
    const same = Array.from({ length: 200 }, (_, i) => image(i, `a${i % 3}`))
    expect(imagesFit(same)).toBe(true)
    expect(imagesFit([image(0, null), image(1, null)], 0)).toBe(true)
  })
})
