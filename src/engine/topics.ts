export type TopicName =
  | "doc"
  | "selection"
  | "summary"
  | "camera"
  | "hover"
  | "gesture"
  | "rows"
  | "grid"
  | "resources"
  | "access"

export type TopicMask = number

export const Topic = {
  doc: 1,
  selection: 2,
  summary: 4,
  camera: 8,
  hover: 16,
  gesture: 32,
  rows: 64,
  grid: 128,
  resources: 256,
  access: 512
} as const satisfies Record<TopicName, TopicMask>

export const allTopics: TopicMask = 1023

export const topicNames: ReadonlyArray<TopicName> = [
  "doc",
  "selection",
  "summary",
  "camera",
  "hover",
  "gesture",
  "rows",
  "grid",
  "resources",
  "access"
]
