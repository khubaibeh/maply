export const focusQuietly = (node: HTMLElement): void => {
  const options: FocusOptions & { focusVisible?: boolean } = { preventScroll: true, focusVisible: false }
  node.focus(options)
}
