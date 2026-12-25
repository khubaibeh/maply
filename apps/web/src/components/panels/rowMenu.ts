import { menuItem, menuPopup } from "../../ui/styles.ts"

export const rowMenuPopup = menuPopup({
  minw: "min-w-[232px]",
  maxw: "max-w-[320px]",
  move: "",
  starting: "",
  pos: "fixed inset-auto w-max m-0 overflow-visible text-text [font:inherit] invisible"
})

export const rowMenuItem = (danger: boolean) =>
  menuItem(
    {},
    {
      check: "hover:not-disabled:bg-hover focus-visible:bg-hover",
      color: "text-text",
      icon: danger ? "[&_.icon]:text-bad" : "[&_.icon]:text-muted",
      disabled: "disabled:text-faint disabled:[&_.icon]:text-faint",
      reset: "w-full border-0 bg-transparent [font:inherit] text-left cursor-default"
    }
  )

export const fixMenuFx = "[transition:opacity_var(--dur-pop)_var(--ease),transform_var(--dur-pop)_var(--ease)] key-input:transition-none! [&:popover-open]:starting:opacity-0 [&:popover-open]:starting:motion-safe:[transform:scale(0.96)]"
