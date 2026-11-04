"use client"

import * as React from "react"
import { Menu as MenuPrimitive } from "@base-ui/react/menu"
import { cn } from "cn"
import { HugeiconsIcon } from "@hugeicons/react"
import { ArrowRight01Icon, Tick02Icon } from "@hugeicons/core-free-icons"

function DropdownMenu({ ...props }: MenuPrimitive.Root.Props) {
  return <MenuPrimitive.Root data-slot="dropdown-menu" {...props} />
}

function DropdownMenuPortal({ ...props }: MenuPrimitive.Portal.Props) {
  return <MenuPrimitive.Portal data-slot="dropdown-menu-portal" {...props} />
}

function DropdownMenuTrigger({ ...props }: MenuPrimitive.Trigger.Props) {
  return <MenuPrimitive.Trigger data-slot="dropdown-menu-trigger" {...props} />
}

function DropdownMenuContent({
  align = "start",
  alignOffset = 0,
  side = "bottom",
  sideOffset = 4,
  width = "anchor",
  className,
  children,
  ...props
}: MenuPrimitive.Popup.Props &
  Pick<
    MenuPrimitive.Positioner.Props,
    "align" | "alignOffset" | "side" | "sideOffset"
  > & {
    /**
     * `anchor`: as wide as its trigger. `content`: as wide as its longest
     * item, within the screen; for lists of saved numbers and addresses
     * opened from a small button.
     */
    width?: "anchor" | "content"
  }) {
  return (
    <MenuPrimitive.Portal>
      <MenuPrimitive.Positioner
        className="isolate z-50 outline-none"
        align={align}
        alignOffset={alignOffset}
        side={side}
        sideOffset={sideOffset}
      >
        {/*
          Coss's menu popup: a bordered 8px-radius panel with the soft top
          highlight, rows inset by 4px. It opens instantly (no animation, no
          bounce; DESIGN.md Motion). Destructive items keep their red text
          while highlighted, so Cancel invoice/quote never reads as an
          ordinary action. The scroll area is the inner element so the
          highlight stays put; its scrollbar is hidden.
        */}
        <MenuPrimitive.Popup
          data-slot="dropdown-menu-content"
          className={cn(
            "relative flex min-w-48 origin-(--transform-origin) animate-none! rounded-lg border bg-popover text-popover-foreground shadow-lg/5 transition-none outline-none not-dark:bg-clip-padding before:pointer-events-none before:absolute before:inset-0 before:rounded-[calc(var(--radius-lg)-1px)] before:shadow-[0_1px_--theme(--color-black/4%)] focus:outline-none dark:before:shadow-[0_-1px_--theme(--color-white/6%)]",
            width === "anchor" && "w-(--anchor-width)",
            width === "content" &&
              "w-max max-w-[min(22rem,var(--available-width))]",
            className
          )}
          {...props}
        >
          <div
            data-slot="dropdown-menu-viewport"
            className="no-scrollbar max-h-(--available-height) w-full overflow-x-hidden overflow-y-auto p-1"
          >
            {children}
          </div>
        </MenuPrimitive.Popup>
      </MenuPrimitive.Positioner>
    </MenuPrimitive.Portal>
  )
}

function DropdownMenuGroup({ ...props }: MenuPrimitive.Group.Props) {
  return <MenuPrimitive.Group data-slot="dropdown-menu-group" {...props} />
}

function DropdownMenuLabel({
  className,
  inset,
  ...props
}: MenuPrimitive.GroupLabel.Props & {
  inset?: boolean
}) {
  return (
    <MenuPrimitive.GroupLabel
      data-slot="dropdown-menu-label"
      data-inset={inset}
      className={cn(
        "px-2 py-1.5 text-xs font-medium text-muted-foreground data-inset:ps-9 sm:data-inset:ps-8",
        className
      )}
      {...props}
    />
  )
}

function DropdownMenuItem({
  className,
  inset,
  variant = "default",
  ...props
}: MenuPrimitive.Item.Props & {
  inset?: boolean
  variant?: "default" | "destructive" | "navigation"
}) {
  return (
    <MenuPrimitive.Item
      data-slot="dropdown-menu-item"
      data-inset={inset}
      data-variant={variant}
      className={cn(
        "group/dropdown-menu-item relative flex cursor-default items-center gap-2 rounded-sm px-2 py-1 text-base text-foreground outline-hidden select-none data-highlighted:bg-accent data-highlighted:text-accent-foreground data-inset:ps-8 max-md:min-h-11 sm:text-sm md:min-h-7 data-disabled:pointer-events-none data-disabled:opacity-64 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4.5 sm:[&_svg:not([class*='size-'])]:size-4 [&>svg]:-mx-0.5 [&>svg:not([class*='opacity-'])]:opacity-80",
        // Destructive rows keep their red text, and a red wash when highlighted.
        "data-[variant=destructive]:text-destructive-foreground data-[variant=destructive]:data-highlighted:bg-destructive/10 data-[variant=destructive]:data-highlighted:text-destructive-foreground dark:data-[variant=destructive]:data-highlighted:bg-destructive/20 data-[variant=destructive]:*:[svg]:text-destructive-foreground",
        variant === "navigation" && "aria-[current=page]:bg-accent",
        className
      )}
      {...props}
    />
  )
}

function DropdownMenuSub({ ...props }: MenuPrimitive.SubmenuRoot.Props) {
  return <MenuPrimitive.SubmenuRoot data-slot="dropdown-menu-sub" {...props} />
}

function DropdownMenuSubTrigger({
  className,
  inset,
  value,
  children,
  ...props
}: MenuPrimitive.SubmenuTrigger.Props & {
  inset?: boolean
  /**
   * The current choice inside the submenu, shown muted before the chevron
   * (Sort by · Date), so the row reads without opening it.
   */
  value?: React.ReactNode
}) {
  return (
    <MenuPrimitive.SubmenuTrigger
      data-slot="dropdown-menu-sub-trigger"
      data-inset={inset}
      className={cn(
        "flex cursor-default items-center gap-2 rounded-sm px-2 py-1 text-base text-foreground outline-hidden select-none data-highlighted:bg-accent data-highlighted:text-accent-foreground data-inset:ps-8 data-popup-open:bg-accent data-popup-open:text-accent-foreground max-md:min-h-11 sm:text-sm md:min-h-7 data-open:bg-accent data-open:text-accent-foreground data-disabled:pointer-events-none data-disabled:opacity-64 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4.5 sm:[&_svg:not([class*='size-'])]:size-4 [&>svg:not(:last-child)]:-mx-0.5",
        className
      )}
      {...props}
    >
      {children}
      {value !== undefined ? (
        <span
          data-slot="dropdown-menu-sub-trigger-value"
          className="ms-auto max-w-32 truncate ps-3 font-normal text-muted-foreground"
        >
          {value}
        </span>
      ) : null}
      <HugeiconsIcon
        icon={ArrowRight01Icon}
        strokeWidth={2}
        className={cn(
          "-me-0.5 opacity-80 rtl:rotate-180",
          value === undefined ? "ms-auto" : "text-muted-foreground"
        )}
      />
    </MenuPrimitive.SubmenuTrigger>
  )
}

function DropdownMenuSubContent({
  align = "start",
  alignOffset = -5,
  side = "inline-end",
  sideOffset = 0,
  className,
  ...props
}: React.ComponentProps<typeof DropdownMenuContent>) {
  return (
    <DropdownMenuContent
      data-slot="dropdown-menu-sub-content"
      className={cn("w-auto min-w-36", className)}
      align={align}
      alignOffset={alignOffset}
      side={side}
      sideOffset={sideOffset}
      {...props}
    />
  )
}

function DropdownMenuCheckboxItem({
  className,
  children,
  checked,
  inset,
  ...props
}: MenuPrimitive.CheckboxItem.Props & {
  inset?: boolean
}) {
  return (
    <MenuPrimitive.CheckboxItem
      data-slot="dropdown-menu-checkbox-item"
      data-inset={inset}
      className={cn(
        "relative flex cursor-default items-center gap-2 rounded-sm py-1 ps-2 pe-8 text-base text-foreground outline-hidden select-none data-highlighted:bg-accent data-highlighted:text-accent-foreground data-inset:ps-8 max-md:min-h-11 sm:text-sm md:min-h-7 data-disabled:pointer-events-none data-disabled:opacity-64 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4.5 sm:[&_svg:not([class*='size-'])]:size-4",
        className
      )}
      checked={checked}
      {...props}
    >
      <span
        className="pointer-events-none absolute end-2 flex items-center justify-center"
        data-slot="dropdown-menu-checkbox-item-indicator"
      >
        <MenuPrimitive.CheckboxItemIndicator>
          <HugeiconsIcon icon={Tick02Icon} strokeWidth={2} />
        </MenuPrimitive.CheckboxItemIndicator>
      </span>
      {children}
    </MenuPrimitive.CheckboxItem>
  )
}

/**
 * A toggle row: a checkbox item drawn as a label with a small switch at its
 * end, for settings that turn on and off (a List column). The menu stays
 * open while it is used.
 */
function DropdownMenuSwitchItem({
  className,
  children,
  ...props
}: MenuPrimitive.CheckboxItem.Props) {
  return (
    <MenuPrimitive.CheckboxItem
      data-slot="dropdown-menu-switch-item"
      closeOnClick={false}
      className={cn(
        "group/switch-item relative flex cursor-default items-center gap-2 rounded-sm px-2 py-1 text-base text-foreground outline-hidden select-none data-highlighted:bg-accent data-highlighted:text-accent-foreground max-md:min-h-11 sm:text-sm md:min-h-7 data-disabled:pointer-events-none data-disabled:opacity-64 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4.5 sm:[&_svg:not([class*='size-'])]:size-4",
        className
      )}
      {...props}
    >
      {children}
      <span
        aria-hidden="true"
        data-slot="dropdown-menu-switch-item-track"
        className="ms-auto inline-flex h-4 w-7 shrink-0 items-center rounded-full bg-input p-0.5 transition-colors group-data-checked/switch-item:bg-primary"
      >
        <span className="block size-3 rounded-full bg-background shadow-sm/5 transition-transform group-data-checked/switch-item:translate-x-3 rtl:group-data-checked/switch-item:-translate-x-3 dark:group-data-unchecked/switch-item:bg-foreground" />
      </span>
    </MenuPrimitive.CheckboxItem>
  )
}

function DropdownMenuRadioGroup({ ...props }: MenuPrimitive.RadioGroup.Props) {
  return (
    <MenuPrimitive.RadioGroup
      data-slot="dropdown-menu-radio-group"
      {...props}
    />
  )
}

function DropdownMenuRadioItem({
  className,
  children,
  inset,
  ...props
}: MenuPrimitive.RadioItem.Props & {
  inset?: boolean
}) {
  return (
    <MenuPrimitive.RadioItem
      data-slot="dropdown-menu-radio-item"
      data-inset={inset}
      className={cn(
        "relative flex cursor-default items-center gap-2 rounded-sm py-1 ps-2 pe-8 text-base text-foreground outline-hidden select-none data-highlighted:bg-accent data-highlighted:text-accent-foreground data-inset:ps-8 max-md:min-h-11 sm:text-sm md:min-h-7 data-disabled:pointer-events-none data-disabled:opacity-64 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4.5 sm:[&_svg:not([class*='size-'])]:size-4",
        className
      )}
      {...props}
    >
      <span
        className="pointer-events-none absolute end-2 flex items-center justify-center"
        data-slot="dropdown-menu-radio-item-indicator"
      >
        <MenuPrimitive.RadioItemIndicator>
          <HugeiconsIcon icon={Tick02Icon} strokeWidth={2} />
        </MenuPrimitive.RadioItemIndicator>
      </span>
      {children}
    </MenuPrimitive.RadioItem>
  )
}

/**
 * A short choice inside a menu drawn as a segmented control (Order: Newest
 * first | Oldest first). Its segments are `DropdownMenuSegment` radio items,
 * so arrow keys and screen readers treat them as the menu's own rows.
 */
function DropdownMenuSegmented({
  className,
  ...props
}: MenuPrimitive.RadioGroup.Props) {
  return (
    <MenuPrimitive.RadioGroup
      data-slot="dropdown-menu-segmented"
      className={cn(
        "mx-1 my-1 grid auto-cols-fr grid-flow-col gap-0.5 rounded-lg bg-muted p-0.5",
        className
      )}
      {...props}
    />
  )
}

function DropdownMenuSegment({
  className,
  ...props
}: MenuPrimitive.RadioItem.Props) {
  return (
    <MenuPrimitive.RadioItem
      data-slot="dropdown-menu-segment"
      closeOnClick={false}
      className={cn(
        "flex min-w-0 cursor-default items-center justify-center gap-1.5 truncate rounded-md px-2 py-1.5 text-xs font-medium text-muted-foreground outline-hidden select-none data-highlighted:text-foreground data-highlighted:ring-2 data-highlighted:ring-ring max-md:min-h-11 max-md:py-2.5 data-checked:bg-background data-checked:text-foreground data-checked:shadow-sm/5 dark:data-checked:bg-input data-disabled:pointer-events-none data-disabled:opacity-64 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-3.5",
        className
      )}
      {...props}
    />
  )
}

function DropdownMenuSeparator({
  className,
  ...props
}: MenuPrimitive.Separator.Props) {
  return (
    <MenuPrimitive.Separator
      data-slot="dropdown-menu-separator"
      className={cn("mx-2 my-1 h-px bg-border", className)}
      {...props}
    />
  )
}

function DropdownMenuShortcut({
  className,
  ...props
}: React.ComponentProps<"kbd">) {
  return (
    <kbd
      data-slot="dropdown-menu-shortcut"
      className={cn(
        "ms-auto font-sans text-xs font-medium tracking-widest text-muted-foreground/72",
        className
      )}
      {...props}
    />
  )
}

export {
  DropdownMenu,
  DropdownMenuPortal,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuLabel,
  DropdownMenuItem,
  DropdownMenuCheckboxItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSegmented,
  DropdownMenuSegment,
  DropdownMenuSeparator,
  DropdownMenuSwitchItem,
  DropdownMenuShortcut,
  DropdownMenuSub,
  DropdownMenuSubTrigger,
  DropdownMenuSubContent,
}
