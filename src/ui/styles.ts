export type Parts = Record<string, string>

const pick = (...groups: Array<Parts | undefined>): string => {
  const out: Parts = {}
  for (const group of groups) {
    if (group) Object.assign(out, group)
  }
  return Object.values(out).filter((value) => value !== "").join(" ")
}

export type BtnSize = "base" | "small"
export type BtnLook = "plain" | "quiet" | "solid" | "danger" | "outline"
export type BtnOpts = { size?: BtnSize; look?: BtnLook; icon?: boolean; danger?: boolean }

const btnBase: Parts = {
  marker: "btn",
  disp: "inline-flex",
  items: "items-center",
  justify: "justify-center",
  gap: "gap-1.5",
  h: "h-7",
  minw: "min-w-7",
  px: "px-2.5",
  border: "border border-transparent",
  rad: "rounded-md",
  bg: "bg-transparent",
  color: "text-text",
  fs: "",
  fw: "font-medium",
  nowrap: "whitespace-nowrap",
  tr: "transition-[background-color,color] duration-[120ms] ease-(--ease)",
  hov: "hover:not-disabled:not-aria-disabled:bg-hover",
  hovColor: "",
  act: "active:not-disabled:not-aria-disabled:bg-active",
  pressed: "aria-pressed:[background-image:linear-gradient(180deg,var(--active),var(--hover))] aria-pressed:not-focus-visible:shadow-[inset_0_1px_2px_var(--lo)] aria-pressed:text-text",
  on: "[&.on]:[background-image:linear-gradient(180deg,var(--active),var(--hover))] [&.on]:not-focus-visible:shadow-[inset_0_1px_2px_var(--lo)] [&.on]:text-text",
  shadow: "",
  cur: "",
  ov: "",
  dOp: "disabled:opacity-40 aria-disabled:opacity-40",
  dCur: "aria-disabled:cursor-default",
  dBg: "",
  dShadow: "",
  dColor: "",
  dkBg: "",
  dkHov: "",
  dkShadow: "",
  dkColor: "",
  focus: "focus-visible:outline-none focus-visible:shadow-[0_0_0_2px_var(--chrome),0_0_0_3.5px_var(--ff-line)]",
}

const btnSmall: Parts = {
  mSize: "small",
  h: "h-6",
  minw: "min-w-6",
  px: "px-2",
  gap: "gap-[5px]",
  rad: "rounded-sm",
  fs: "text-sm",
}

const btnIcon: Parts = {
  mIcon: "icon-only",
  w: "w-7",
  px: "p-0",
  border: "border-0",
  color: "text-text-2",
  hovColor: "hover:not-disabled:not-aria-disabled:text-text",
  dOp: "disabled:opacity-100 aria-disabled:opacity-100",
  dColor: "disabled:text-faint aria-disabled:text-faint",
  pressed: "aria-pressed:[background-image:linear-gradient(180deg,var(--active),var(--hover))] aria-pressed:not-focus-visible:shadow-[inset_0_1px_2px_var(--lo)] aria-pressed:not-disabled:not-aria-disabled:text-text",
  on: "[&.on]:[background-image:linear-gradient(180deg,var(--active),var(--hover))] [&.on]:not-focus-visible:shadow-[inset_0_1px_2px_var(--lo)] [&.on]:not-disabled:not-aria-disabled:text-text",
}

const btnIconDanger: Parts = {
  danger: "danger",
  color: "text-bad",
  dColor: "disabled:text-faint",
}

const btnIconSmall: Parts = {
  ...btnIcon,
  w: "w-[22px]",
  minw: "min-w-[22px]",
  h: "h-[22px]",
}

const solidFull: Parts = {
  mLook: "solid",
  pressed: "",
  on: "",
  bg: "[background:linear-gradient(#262626,#1a1a1a)_padding-box,linear-gradient(180deg,#5a5a5a,#1a1a1a)_border-box]",
  shadow: "shadow-[0_1px_2px_rgba(0,0,0,0.14)]",
  color: "text-white",
  hov: "hover:not-disabled:not-aria-disabled:[background:linear-gradient(#333333,#262626)_padding-box,linear-gradient(180deg,#666666,#262626)_border-box]",
  dOp: "disabled:opacity-100 aria-disabled:opacity-100",
  dBg: "disabled:[background:var(--hover)] aria-disabled:[background:var(--hover)]",
  dShadow: "disabled:shadow-[inset_0_0_0_1px_var(--border)] aria-disabled:shadow-[inset_0_0_0_1px_var(--border)]",
  dColor: "disabled:text-faint aria-disabled:text-faint",
  dkBg: "dark:not-disabled:not-aria-disabled:[background:linear-gradient(#f7f7f7,#e8e8e8)_padding-box,linear-gradient(180deg,#ffffff,#cfcfcf)_border-box]",
  dkHov: "dark:hover:not-disabled:not-aria-disabled:[background:linear-gradient(#e6e6e6,#d6d6d6)_padding-box,linear-gradient(180deg,#f2f2f2,#bdbdbd)_border-box]",
  dkShadow: "dark:not-disabled:not-aria-disabled:shadow-[0_1px_2px_rgba(0,0,0,0.45)]",
  dkColor: "dark:not-disabled:not-aria-disabled:text-[#111111]",
}

const outlineFull: Parts = {
  mLook: "outline",
  pressed: "",
  on: "",
  bg: "[background:linear-gradient(#ffffff,#fafafa)_padding-box,linear-gradient(180deg,#e6e6e6,#cdcdcd)_border-box]",
  shadow: "shadow-[0_1px_2px_rgba(0,0,0,0.06)]",
  hov: "hover:not-disabled:not-aria-disabled:[background:linear-gradient(#f7f7f7,#f2f2f2)_padding-box,linear-gradient(180deg,#e0e0e0,#c6c6c6)_border-box]",
  dOp: "disabled:opacity-100 aria-disabled:opacity-100",
  dBg: "disabled:[background:var(--hover)] aria-disabled:[background:var(--hover)]",
  dShadow: "disabled:shadow-[inset_0_0_0_1px_var(--border)] aria-disabled:shadow-[inset_0_0_0_1px_var(--border)]",
  dColor: "disabled:text-faint aria-disabled:text-faint",
  dkBg: "dark:not-disabled:not-aria-disabled:[background:linear-gradient(#2b2b2b,#242424)_padding-box,linear-gradient(180deg,#555555,#2a2a2a)_border-box]",
  dkHov: "dark:hover:not-disabled:not-aria-disabled:[background:linear-gradient(#333333,#2b2b2b)_padding-box,linear-gradient(180deg,#5e5e5e,#303030)_border-box]",
  dkShadow: "dark:not-disabled:not-aria-disabled:shadow-[0_1px_2px_rgba(0,0,0,0.45)]",
  dkColor: "dark:not-disabled:not-aria-disabled:text-text",
}

const dangerFull: Parts = {
  ...solidFull,
  mLook: "solid danger",
  bg: "[background:linear-gradient(#e5484d,#db3b40)_padding-box,linear-gradient(180deg,#f3878a,#db3b40)_border-box]",
  shadow: "shadow-[0_1px_2px_rgba(0,0,0,0.12)]",
  hov: "hover:not-disabled:not-aria-disabled:[background:linear-gradient(#d63f44,#cc3237)_padding-box,linear-gradient(180deg,#ea7d80,#cc3237)_border-box]",
  dkBg: "dark:not-disabled:not-aria-disabled:[background:linear-gradient(#cf4348,#c23a3f)_padding-box,linear-gradient(180deg,#e87a7e,#c23a3f)_border-box]",
  dkHov: "dark:hover:not-disabled:not-aria-disabled:[background:linear-gradient(#cf4348,#c23a3f)_padding-box,linear-gradient(180deg,#e87a7e,#c23a3f)_border-box]",
  dkColor: "dark:not-disabled:not-aria-disabled:text-white",
}

const looks: Record<BtnLook, Parts> = {
  plain: {},
  quiet: {
    mLook: "quiet",
    color: "text-text-2",
    hovColor: "hover:not-disabled:not-aria-disabled:text-text",
    pressed: "aria-pressed:[background-image:linear-gradient(180deg,var(--active),var(--hover))] aria-pressed:not-focus-visible:shadow-[inset_0_1px_2px_var(--lo)]",
    on: "[&.on]:[background-image:linear-gradient(180deg,var(--active),var(--hover))] [&.on]:not-focus-visible:shadow-[inset_0_1px_2px_var(--lo)]",
  },
  solid: solidFull,
  danger: dangerFull,
  outline: outlineFull,
}

export const btn = (opts: BtnOpts = {}, extra?: Parts): string => {
  const { size = "base", look = "plain", icon = false, danger = false } = opts
  const small = size === "small"
  return pick(
    btnBase,
    small ? btnSmall : undefined,
    icon ? (small ? btnIconSmall : btnIcon) : undefined,
    looks[look],
    icon && danger ? btnIconDanger : undefined,
    extra
  )
}

export const btnSegment: Parts = {
  pos: "relative",
  h: "h-6",
  minw: "min-w-0",
  border: "[border:var(--seg-bw)_solid_transparent]",
  rad: "rounded-md",
  color: "text-text-2",
  fs: "text-sm",
  tr: "[transition:color_var(--dur-slide)_ease] key-input:transition-none!",
  hov: "hover:not-disabled:not-aria-disabled:not-aria-pressed:[background:transparent]",
  hovColor: "hover:not-disabled:not-aria-disabled:not-aria-pressed:text-text",
  act: "[&:active:not(:hover,:disabled,[aria-disabled=true],[aria-pressed=true])]:bg-active",
  pressed: "aria-pressed:[background:transparent] aria-pressed:not-focus-visible:shadow-[inset_0_1px_2px_var(--lo)] aria-pressed:text-text",
}

export const btnArrow: Parts = {
  flex: "flex-1",
  minw: "min-w-0",
  h: "h-[26px]",
  px: "p-0",
  border: "[border:var(--seg-bw)_solid_transparent]",
  color: "text-text-2",
  hov: "hover:not-disabled:[background:var(--seg-on)]",
  hovBorder: "hover:not-disabled:border-(--seg-on-border)",
  hovShadow: "hover:not-disabled:shadow-(--seg-on-shadow)",
  hovColor: "hover:not-disabled:text-text",
  dOp: "disabled:opacity-100 aria-disabled:not-disabled:opacity-40",
  dColor: "disabled:text-faint",
}

export const btnNotice: Parts = {
  h: "h-[22px]",
  minw: "min-w-0",
  px: "px-[9px]",
  rad: "rounded-sm",
  fs: "text-sm",
}

export const btnListEmpty: Parts = {
  mt: "mt-1",
}

export const sep = (extra?: Parts): string =>
  pick({ marker: "sep", box: "w-px h-4 flex-none bg-border", mx: "mx-1" }, extra)

export const kbd = (extra?: Parts): string =>
  pick(
    {
      marker: "kbd",
      disp: "inline-flex items-center justify-center",
      min: "min-w-[18px]",
      h: "h-[18px]",
      px: "px-[5px]",
      border: "border border-transparent",
      rad: "rounded-[4px]",
      bg: "[background:linear-gradient(var(--kbd-face),var(--kbd-face))_padding-box,linear-gradient(180deg,var(--key-top),var(--key-bot))_border-box]",
      color: "text-text-2",
      font: "font-sans font-medium text-xs leading-none [font-feature-settings:'tnum','zero','cv11']",
      nowrap: "whitespace-nowrap",
    },
    extra
  )

export const icon = (extra?: Parts): string =>
  pick({ marker: "icon", box: "[display:block] size-3.5 flex-none" }, extra)

export const num = (extra?: Parts): string =>
  pick({ marker: "num", fx: "[font-feature-settings:'tnum','zero','cv11']" }, extra)

export const spinner = "flex-none size-[18px] border-2 border-solid border-border-strong border-t-text rounded-[50%] animate-[spin_800ms_linear_infinite]"

export const barTrack = "w-[220px] h-1 overflow-hidden rounded-[99px] bg-hover"

export const barFill = "[display:block] w-[40%] h-full rounded-[99px] bg-ink animate-[slide_1.1s_var(--ease)_infinite]"

export type PulseOpts = { small?: boolean }

export const pulse = (opts: PulseOpts = {}, extra?: Parts): string =>
  pick(
    {
      marker: "pulse",
      box: "flex-none border-[1.5px] border-solid border-border-strong border-t-text rounded-[50%] [background:none] animate-[spin_800ms_linear_infinite]",
      size: "size-3.5",
    },
    opts.small ? { size: "size-3" } : undefined,
    extra
  )

export const notice = (extra?: Parts): string =>
  pick(
    {
      marker: "notice",
      box: "inline-flex items-center gap-2 h-[30px] pl-2.5 pr-[3px] border border-border rounded-lg bg-surface text-text-2 text-sm whitespace-nowrap",
      icon: "[&_.icon]:text-text-2",
      warn: "[&.warn]:border-transparent [&.warn]:bg-warn-soft [&.warn]:text-text [&.warn_.icon]:text-warn",
    },
    extra
  )

export const updating = (extra?: Parts): string =>
  pick(
    {
      marker: "updating",
      box: "absolute top-3 left-1/2 z-[3] [transform:translateX(-50%)] inline-flex items-center gap-1.5 h-6 px-2.5 border border-border rounded-full bg-surface text-text-2 text-sm pointer-events-none opacity-0 animate-[updating-in_120ms_ease-out_250ms_forwards]",
    },
    extra
  )

export const badge = (extra?: Parts): string =>
  pick(
    {
      marker: "badge",
      box: "inline-flex flex-none items-center gap-1 h-[18px] px-1.5 rounded-full bg-hover text-text-2 text-xs font-medium",
      icon: "[&_.icon]:size-3.5",
      warn: "[&.warn]:bg-warn-soft [&.warn]:text-warn",
    },
    extra
  )

export const hintText = (extra?: Parts): string =>
  pick({ marker: "hint-text", box: "mt-2 mx-0 mb-0 text-muted text-sm leading-[1.45] text-pretty" }, extra)

export const listEmpty = (extra?: Parts): string =>
  pick(
    {
      marker: "list-empty",
      box: "flex flex-col items-center gap-1.5 text-muted text-sm text-center",
      pad: "px-5 py-7",
      strong: "[&_strong]:text-text [&_strong]:text-base [&_strong]:font-medium",
      span: "[&_span]:max-w-[240px] [&_span]:leading-[1.45] [&_span]:text-balance",
      btn: "[&_.btn]:mt-1",
    },
    extra
  )

export const emptyIcon = (extra?: Parts): string =>
  pick(
    {
      marker: "empty-icon",
      box: "flex items-center justify-center size-9 mb-1.5 border border-border rounded-[9px] bg-surface text-text-2",
      bad: "[&.bad]:text-bad",
      icon: "[&_.icon]:size-4",
    },
    extra
  )

export const suggest = (extra?: Parts): string =>
  pick({ marker: "suggest", box: "flex flex-wrap gap-1 [.field-error+&]:-mt-0.5" }, extra)

export const suggestChip = (extra?: Parts): string =>
  pick(
    {
      marker: "suggest-chip",
      box: "inline-flex items-center h-[22px] px-[7px] border border-border-strong rounded-sm bg-transparent text-text-2 text-sm font-medium",
      hov: "hover:not-disabled:bg-hover hover:not-disabled:text-text",
    },
    extra
  )

export const fieldError = (extra?: Parts): string =>
  pick({ marker: "field-error", box: "mt-[-2px] mx-0 mb-0 text-bad text-sm leading-[1.45]" }, extra)

export const selectBox = (extra?: Parts): string =>
  pick({ marker: "select-box", box: "flex min-w-0" }, extra)

export const chip = (extra?: Parts): string =>
  pick(
    {
      marker: "chip",
      box: "inline-flex items-center justify-center gap-1.5 h-6 min-w-[26px] px-2 border-0 rounded-md bg-transparent text-text-2 text-sm font-medium whitespace-nowrap transition-[background-color,color] duration-[120ms] ease-(--ease)",
      single: "has-[>.icon:only-child]:w-[26px] has-[>.icon:only-child]:p-0",
      hov: "hover:not-disabled:bg-hover hover:not-disabled:text-text",
      pressed: "aria-pressed:[background-image:linear-gradient(180deg,var(--active),var(--hover))] aria-pressed:shadow-[inset_0_1px_2px_var(--lo)] aria-pressed:text-text",
      dis: "disabled:opacity-[0.35]",
      count: "[&_.n]:text-muted [&_.n]:font-normal [&_.n]:[font-feature-settings:'tnum','zero','cv11']",
      issues: "[&.issues_.icon]:text-warn [&.issues_.n]:text-warn",
    },
    extra
  )

export const search = (extra?: Parts): string =>
  pick(
    {
      marker: "search",
      box: "relative flex items-center gap-2 pl-2 pr-1 border border-transparent rounded-md [background:linear-gradient(var(--fface),var(--fface))_padding-box,linear-gradient(180deg,var(--f-top),var(--f-bot))_border-box] shadow-[inset_0_1px_1px_var(--f-in)]",
      h: "h-[26px]",
      fs: "text-sm",
      m: "mx-2.5 mb-2",
      flex: "flex-none",
      focus: "focus-within:border-(--ff-line) focus-within:[background:var(--fface)] focus-within:shadow-[0_0_0_3px_var(--ff-ring)]",
      icon: "[&>.icon]:text-muted [&>.icon]:pointer-events-none",
      input: "[&_input]:flex-1 [&_input]:min-w-0 [&_input]:h-full [&_input]:p-0 [&_input]:border-0 [&_input]:outline-none [&_input]:bg-transparent [&_input]:text-text [&_input::placeholder]:text-muted",
      cancel: "[&_input::-webkit-search-cancel-button]:appearance-none [&_input::-webkit-search-cancel-button]:hidden [&_input::-webkit-search-decoration]:appearance-none [&_input::-webkit-search-decoration]:hidden",
      clear: "[&_.btn.clear]:ml-auto",
    },
    extra
  )

export const field = (opts: { area?: boolean } = {}, extra?: Parts): string =>
  pick(
    {
      marker: "field",
      box: "relative flex gap-2 min-w-0 border border-transparent rounded-md [background:linear-gradient(var(--fface),var(--fface))_padding-box,linear-gradient(180deg,var(--f-top),var(--f-bot))_border-box] shadow-[inset_0_1px_1px_var(--f-in)] text-text",
      items: "items-center",
      h: "h-[26px]",
      px: "px-2",
      fs: "text-sm",
      focus: "[&:focus-within:not(.disabled,.err)]:border-(--ff-line) [&:focus-within:not(.disabled,.err)]:[background:var(--fface)] [&:focus-within:not(.disabled,.err)]:shadow-[0_0_0_3px_var(--ff-ring)]",
      err: "[&.err:not(.disabled)]:border-(--fe-line) [&.err:not(.disabled)]:[background:var(--fface)] [&.err:focus-within]:border-(--fe-line) [&.err:focus-within]:shadow-[0_0_0_3px_var(--fe-ring)]",
      disabled: "[&.disabled]:border [&.disabled]:border-dashed [&.disabled]:border-border-strong [&.disabled]:[background:transparent] [&.disabled]:shadow-none [&.disabled]:text-text-2 [&.disabled]:pointer-events-none",
      input: "[&_input]:flex-1 [&_input]:w-0 [&_input]:min-w-0 [&_input]:h-full [&_input]:p-0 [&_input]:border-0 [&_input]:bg-transparent [&_input]:outline-none [&_input::placeholder]:text-muted [&_textarea]:flex-1 [&_textarea]:w-0 [&_textarea]:min-w-0 [&_textarea]:h-full [&_textarea]:p-0 [&_textarea]:border-0 [&_textarea]:bg-transparent [&_textarea]:outline-none [&_textarea::placeholder]:text-muted",
      unit: "[&_.unit]:flex-none [&_.unit]:ml-auto [&_.unit]:text-muted",
      tag: "[&_.field-tag]:flex-none [&_.field-tag]:min-w-[10px] [&_.field-tag]:text-muted [&_.field-tag]:select-none",
      ...(opts.area
        ? {
            items: "items-stretch",
            h: "h-auto",
            px: "px-2.5 py-[7px]",
            fs: "text-base",
            area: "[&_textarea]:min-h-12 [&_textarea]:leading-[1.45] [&_textarea]:resize-y",
          }
        : {}),
    },
    extra
  )

export const switchKnob = (extra?: Parts): string =>
  pick(
    {
      marker: "switch",
      box: "relative flex-none w-[30px] h-[18px] rounded-full bg-border-strong",
      before: "before:content-[''] before:absolute before:inset-0 before:rounded-[inherit] before:[background:radial-gradient(120%_150%_at_50%_-15%,var(--ink-top),var(--ink-bot)_72%)] before:opacity-0 before:[transition:opacity_var(--dur-toggle)_ease] key-input:before:transition-none!",
      after: "after:content-[''] after:absolute after:top-0.5 after:left-0.5 after:size-3.5 after:rounded-full after:[--ka:var(--knob-a)] after:[--kb:var(--knob-b)] after:[background:radial-gradient(circle_at_35%_30%,var(--ka),var(--kb))] after:shadow-[0_1px_2px_rgba(0,0,0,0.25)] after:[transition:transform_var(--dur-toggle)_var(--ease-in-out),--ka_var(--dur-toggle)_ease,--kb_var(--dur-toggle)_ease] motion-reduce:after:[transition:--ka_var(--dur-toggle)_ease,--kb_var(--dur-toggle)_ease] key-input:after:transition-none!",
      onBefore: "[.pt-toggle[aria-pressed=true]_&]:before:opacity-100 [.bind-toggle[aria-checked=true]_&]:before:opacity-100",
      onAfter: "[.pt-toggle[aria-pressed=true]_&]:after:[--ka:var(--knob-on-a)] [.pt-toggle[aria-pressed=true]_&]:after:[--kb:var(--knob-on-b)] [.pt-toggle[aria-pressed=true]_&]:after:[transform:translateX(12px)] [.bind-toggle[aria-checked=true]_&]:after:[--ka:var(--knob-on-a)] [.bind-toggle[aria-checked=true]_&]:after:[--kb:var(--knob-on-b)] [.bind-toggle[aria-checked=true]_&]:after:[transform:translateX(12px)] [.bind-toggle[aria-checked=mixed]_&]:after:[transform:translateX(6px)]",
      focus: "[.pt-toggle:focus-visible_&]:shadow-[0_0_0_2px_var(--chrome),0_0_0_3.5px_var(--ff-line)]",
    },
    extra
  )

export const seg = (extra?: Parts): string =>
  pick(
    {
      marker: "seg",
      box: "[--n:2] [--i:0] relative grid grid-flow-col auto-cols-[minmax(0,1fr)] gap-[3px] p-[3px] rounded-[9px] bg-(--tray) shadow-[inset_0_0_0_1px_var(--tray-edge)]",
      pill: "before:content-[''] before:absolute before:top-[3px] before:left-[3px] before:w-[calc((100%-6px-(var(--n)-1)*3px)/var(--n))] before:h-[calc(100%-6px)] before:[border:var(--seg-bw)_solid_var(--seg-on-border)] before:rounded-md before:[background:var(--seg-on)] before:shadow-(--seg-on-shadow) before:[transform:translateX(calc(var(--i)*(100%+3px)))] before:[transition:transform_var(--dur-slide)_var(--ease-in-out),opacity_var(--dur-slide)_ease] before:pointer-events-none motion-reduce:before:[transition:opacity_var(--dur-slide)_ease] key-input:before:transition-none!",
      n3: "[&:has(>_:nth-child(3)):not(:has(>_:nth-child(4)))]:[--n:3]",
      n4: "has-[>:nth-child(4)]:[--n:4]",
      i1: "has-[>:nth-child(2):is([aria-pressed=true],[aria-selected=true])]:[--i:1]",
      i2: "has-[>:nth-child(3):is([aria-pressed=true],[aria-selected=true])]:[--i:2]",
      i3: "has-[>:nth-child(4):is([aria-pressed=true],[aria-selected=true])]:[--i:3]",
      none: "[&:not(:has(>_:is([aria-pressed=true],[aria-selected=true])))]:before:opacity-0",
    },
    extra
  )

export const screenTab = (extra?: Parts): string =>
  pick(
    {
      marker: "screen-tab",
      box: "relative inline-flex items-center justify-center gap-1.5 h-6 px-2.5 [border:var(--seg-bw)_solid_transparent] rounded-md bg-transparent text-text-2 font-medium text-base leading-[normal] [font-feature-settings:normal] [transition:color_var(--dur-slide)_ease] key-input:transition-none!",
      hov: "hover:text-text",
      selected: "aria-selected:text-text",
      focus: "focus-visible:outline-none focus-visible:shadow-[0_0_0_2px_var(--chrome),0_0_0_3.5px_var(--ff-line)]",
    },
    extra
  )

export const menuPositioner = (extra?: Parts): string =>
  pick(
    { marker: "menu-positioner", box: "z-50 m-0 p-0 border-0 bg-transparent overflow-visible" },
    extra
  )

export const menuPopup = (extra?: Parts): string =>
  pick(
    {
      marker: "menu-popup",
      minw: "min-w-[230px]",
      box: "p-1 border border-transparent rounded-xl [background:linear-gradient(var(--raised),var(--raised))_padding-box,linear-gradient(180deg,var(--pop-top),var(--pop-bot))_border-box] shadow-(--sh-pop)",
      move: "[.menu-positioner>&]:[transform-origin:var(--transform-origin,top_left)] [.menu-positioner>&]:[transition:opacity_var(--dur-pop)_var(--ease),transform_var(--dur-pop)_var(--ease)] key-input:[.menu-positioner>&]:transition-none!",
      starting: "[.menu-positioner>&]:data-starting-style:opacity-0 [.menu-positioner>&]:data-starting-style:motion-safe:[transform:scale(0.96)] [.menu-positioner>&]:data-ending-style:opacity-0 [.menu-positioner>&]:data-ending-style:motion-safe:[transform:scale(0.96)] [.menu-positioner>&]:data-ending-style:[transition-duration:var(--dur-pop-out)] [.menu-positioner>&]:data-instant:transition-none",
    },
    extra
  )

export const menuItem = (opts: { danger?: boolean } = {}, extra?: Parts): string =>
  pick(
    {
      marker: "menu-item",
      box: "flex items-center gap-2 h-7 px-2 rounded-md outline-none whitespace-nowrap",
      color: "text-text",
      icon: "[&_.icon]:text-muted",
      check: "data-highlighted:bg-hover",
      disabled: "data-disabled:text-faint data-disabled:[&_.icon]:text-faint",
      hint: "[&_.hint]:ml-auto [&_.hint]:pl-4 [&_.hint]:text-muted [&_.hint]:text-sm",
    },
    opts.danger ? { marker2: "danger", color: "text-bad", icon: "[&_.icon]:text-bad", disabled: "" } : undefined,
    extra
  )

export const menuCheck = (extra?: Parts): string =>
  pick(
    { marker: "menu-check", box: "inline-flex w-3.5 flex-none text-text", icon: "[&_.icon]:text-text" },
    extra
  )

export const projectInput = (extra?: Parts): string =>
  pick(
    {
      marker: "project-input",
      box: "field-sizing-content min-w-[48px] max-w-[320px] h-6 px-1.5 border border-(--ff-line) rounded-md outline-none bg-(--fface) shadow-[0_0_0_3px_var(--ff-ring)] font-medium",
    },
    extra
  )

export const cls = (...groups: Array<Parts | undefined>): string => pick(...groups)

export const selectMenuParts: Parts = {
  minw: "min-w-(--anchor-width)",
  maxw: "max-w-[320px]",
  maxh: "max-h-[min(320px,calc(var(--available-height,320px)-8px))]",
  scroll: "overflow-y-auto",
  items: "[&_.menu-item>div]:min-w-0 [&_.menu-item>div]:overflow-hidden [&_.menu-item>div]:text-ellipsis",
}

export const selectMenu = (extra?: Parts): string =>
  pick(
    {
      marker: "select-menu",
      box: "min-w-(--anchor-width) max-w-[320px] max-h-[min(320px,calc(var(--available-height,320px)-8px))] overflow-y-auto",
      items: "[&_.menu-item>div]:min-w-0 [&_.menu-item>div]:overflow-hidden [&_.menu-item>div]:text-ellipsis",
    },
    extra
  )

export const dialog = (extra?: Parts): string =>
  pick(
    {
      marker: "dialog",
      w: "w-[min(720px,calc(100%-48px))]",
      box: "max-h-[calc(100%-96px)] m-auto p-0 overflow-auto border border-transparent rounded-[14px] [background:linear-gradient(var(--raised),var(--raised))_padding-box,linear-gradient(180deg,var(--pop-top),var(--pop-bot))_border-box] text-text shadow-(--sh-dlg)",
      open: "open:flex open:flex-col open:overflow-hidden open:animate-[pop-in_160ms_var(--ease)] motion-reduce:open:[animation-name:fade-in]",
      backdrop: "backdrop:bg-(--scrim) backdrop:animate-[fade-in_140ms_var(--ease)]",
    },
    extra
  )

export const dialogHead = (extra?: Parts): string =>
  pick(
    {
      marker: "dialog-head",
      box: "flex-none flex items-center gap-2 pt-3.5 pr-3 pb-2.5 pl-[18px]",
      title: "[&_h2]:flex-1 [&_h2]:m-0 [&_h2]:text-lg [&_h2]:font-semibold",
    },
    extra
  )

export const dialogFoot = (opts: { confirm?: boolean } = {}, extra?: Parts): string =>
  pick(
    {
      marker: "dialog-foot",
      box: "flex-none flex items-center gap-2 pt-3 pr-3.5 pb-3 pl-[18px] border-t border-border bg-surface",
      grow: "[&_.grow]:flex-1",
    },
    opts.confirm ? { marker: "confirm-actions", justify: "justify-end" } : undefined,
    extra
  )
