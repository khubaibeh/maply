import { Effect } from "effect"
import { emptyGrid } from "../engine/document.ts"
import { type HasImage, type ParsedProject, parseProjectFile, ProjectFileError, projectLimits, withIds } from "./projectFile.ts"
import { parseSvg, SvgImportError, svgLimits } from "./svgImport.ts"

export const isProjectName = (name: string): boolean => name.toLowerCase().endsWith(".mappd")

export const isSvgFile = (file: File): boolean => file.type === "image/svg+xml" || file.name.toLowerCase().endsWith(".svg")

const readBytes = (file: File, limit: number, tooBig: () => ProjectFileError | SvgImportError) =>
  file.size > limit
    ? Effect.fail(tooBig())
    : Effect.tryPromise({
      try: () => file.arrayBuffer(),
      catch: () => new ProjectFileError({ reason: "broken", detail: "the browser could not read the file" })
    }).pipe(Effect.map((buffer) => new Uint8Array(buffer)))

export const readProjectFile = <E>(file: File, hasImage: HasImage<E>) =>
  Effect.gen(function*() {
    if (!isSvgFile(file)) {
      const bytes = yield* readBytes(file, projectLimits.fileBytes, () => new ProjectFileError({ reason: "too-big", detail: `${file.size} bytes` }))
      return yield* parseProjectFile(bytes, hasImage)
    }
    const bytes = yield* readBytes(file, svgLimits.fileBytes, () => new SvgImportError({ reason: "too-big", detail: `${file.size} bytes` }))
    const parsed = yield* parseSvg(bytes, hasImage)
    const project: ParsedProject = {
      project: { name: parsed.name, canvas: parsed.canvas, grid: emptyGrid, elements: withIds(parsed.shapes) },
      camera: null,
      images: parsed.images,
      repaired: parsed.repaired,
      named: 0,
      gridNotices: []
    }
    return project
  })
