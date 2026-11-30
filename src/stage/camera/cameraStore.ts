import type { View } from "../../domain/model.ts"
import { clampZoom } from "./camera.ts"

export const cameraKey = (project: string): string => `mappd:camera:${project}`

export const cameraSaveMs = 500

export interface KeyStore {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
}

const browserStore = (): Storage | null => {
  try {
    return typeof localStorage === "undefined" ? null : localStorage
  } catch {
    return null
  }
}

export const readCamera = (project: string, store: KeyStore | null = browserStore()): View | null => {
  if (store === null) return null
  let raw: string | null
  try {
    raw = store.getItem(cameraKey(project))
  } catch {
    return null
  }
  if (raw === null) return null
  try {
    const value = JSON.parse(raw) as { x?: unknown; y?: unknown; zoom?: unknown }
    const { x, y, zoom } = value
    if (typeof x !== "number" || typeof y !== "number" || typeof zoom !== "number") return null
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(zoom) || zoom <= 0) return null
    return { x, y, zoom: clampZoom(zoom) }
  } catch {
    return null
  }
}

export const writeCamera = (project: string, view: View, store: KeyStore | null = browserStore()): void => {
  if (store === null) return
  try {
    store.setItem(cameraKey(project), JSON.stringify({ x: view.x, y: view.y, zoom: view.zoom }))
  } catch {
    return
  }
}

export const forgetCamera = (project: string, store: (KeyStore & { removeItem(key: string): void }) | null = browserStore()): void => {
  if (store === null) return
  try {
    store.removeItem(cameraKey(project))
  } catch {
    return
  }
}

export class CameraSaver {
  private pending: { readonly project: string; readonly view: View } | null = null
  private timer: ReturnType<typeof setTimeout> | null = null
  private readonly store: () => KeyStore | null

  constructor(store: () => KeyStore | null = browserStore) {
    this.store = store
  }

  note(project: string, view: View): void {
    if (this.pending !== null && this.pending.project !== project) this.flush()
    this.pending = { project, view }
    if (this.timer === null) this.timer = setTimeout(() => this.flush(), cameraSaveMs)
  }

  flush(): void {
    if (this.timer !== null) clearTimeout(this.timer)
    this.timer = null
    const pending = this.pending
    this.pending = null
    if (pending !== null) writeCamera(pending.project, pending.view, this.store())
  }
}
