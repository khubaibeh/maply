export const untitled = "Untitled"

export const untitledName = (names: ReadonlyArray<string>): string => {
  const taken = new Set(names.map((name) => name.trim()))
  if (!taken.has(untitled)) return untitled
  let n = 2
  while (taken.has(`${untitled} ${n}`)) n++
  return `${untitled} ${n}`
}
