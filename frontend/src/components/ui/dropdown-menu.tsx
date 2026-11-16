"use client"

import * as React from "react"
import { Menu as MenuPrimitive } from "@base-ui/react/menu"
import { cn } from "cn"
import { HugeiconsIcon } from "@hugeicons/react"
import {
  ArrowLeft01Icon,
  ArrowRight01Icon,
  Tick02Icon,
} from "@hugeicons/core-free-icons"

/*
 * Menus inside menus drill in place (DESIGN.md "Drill-down menus", after the
 * ReUI Cascader's drill mode): a row that holds more choices opens on a press,
 * never on hover, as a page laid exactly over its menu, titled with the row's
 * name and led by a back row. Back, the left arrow or Escape returns one level.
 */

/** The popup element of the nearest menu, which a page inside it covers. */
const MenuPopupContext = React.createContext<HTMLElement | null>(null)

type SubmenuPage = { close: () => void; title: string }
const SubmenuPageContext = React.createContext<SubmenuPage | null>(null)

function DropdownMenu({ ...props }: MenuPrimitive.Root.Props) {
  return <MenuPrimitive.Root data-slot="dropdown-menu" {...props} />
}

function DropdownMenuPortal({ ...props }: MenuPrimitive.Portal.Props) {
  return <MenuPrimitive.Portal data-slot="dropdown-menu-portal" {...props} />
}

function DropdownMenuTrigger({ ...props }: MenuPrimitive.Trigger.Props) {
  return <MenuPrimitive.Trigger data-slot="dropdown-menu-trigger" {...props} />
}

/**
 * True while the menu's rows are taller than the room it was given, so the
 * cut edge can fade and say there is more to scroll to (a phone's long
 * record menu). Without ResizeObserver (tests) it stays false.
 */
function useOverflowsBlock(element: HTMLElement | null): boolean {
  const [overflows, setOverflows] = React.useState(false)
  React.useEffect(() => {
    if (!element || typeof ResizeObserver === "undefined") return
    const measure = () =>
      setOverflows(element.scrollHeight > element.clientHeight + 1)
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    for (const child of Array.from(element.children)) observer.observe(child)
    return () => observer.disconnect()
  }, [element])
  return overflows
}

function DropdownMenuContent({
  align = "start",
  alignOffset = 0,
  side = "bottom",
  sideOffset = 4,
  width = "anchor",
  anchor,
  className,
  children,
  ...props
}: MenuPrimitive.Popup.Props &
  Pick<
    MenuPrimitive.Positioner.Props,
    "align" | "alignOffset" | "side" | "sideOffset" | "anchor"
  > & {
    /**
     * `anchor`: at least as wide as its trigger. `auto`: as wide as its
     * content. `content`: as wide as its longest item, within the screen; for
     * lists of saved numbers and addresses opened from a small button. All
     * three keep coss's 8rem floor and grow no wider than 22rem.
     */
    width?: "anchor" | "auto" | "content"
  }) {
  const [popup, setPopup] = React.useState<HTMLElement | null>(null)
  const [viewport, setViewport] = React.useState<HTMLElement | null>(null)
  const overflows = useOverflowsBlock(viewport)
  return (
    <MenuPrimitive.Portal>
      <MenuPrimitive.Positioner
        className="z-50"
        anchor={anchor}
        // A page sits exactly over its menu, so it never flips away.
        collisionAvoidance={
          anchor === undefined ? undefined : { side: "none", align: "shift" }
        }
        align={align}
        alignOffset={alignOffset}
        side={side}
        sideOffset={sideOffset}
      >
        {/*
          Coss's menu popup, class for class: a bordered 8px-radius panel with
          the soft top highlight, rows inset by 4px. The app adds four things:
          it opens instantly (animate-none!, transition-none; DESIGN.md
          Motion), the scroll area hides its scrollbar (dropdowns show none),
          the width is the `width` prop, and a menu taller than the room left
          on screen (a long record menu on a phone) stays inside it border
          and all: the popup itself is bounded, its rows scroll without
          moving the page, and the cut edge fades so the rows past it read as
          more to scroll to, never as clipped. Coss's own `not-[class*='w-']:
          min-w-32` can never apply, because the class list holds its own
          "w-", so the floor is stated per width.
        */}
        <MenuPrimitive.Popup
          data-slot="dropdown-menu-content"
          ref={setPopup}
          className={cn(
            // While one of its pages is open, the page covers it.
            "has-[[data-slot=dropdown-menu-sub-trigger][data-popup-open]]:invisible",
            "relative flex max-h-(--available-height) max-w-[min(22rem,var(--available-width))] origin-(--transform-origin) animate-none! flex-col rounded-lg border bg-popover shadow-lg/5 transition-none outline-none not-dark:bg-clip-padding before:pointer-events-none before:absolute before:inset-0 before:rounded-[calc(var(--radius-lg)-1px)] before:shadow-[0_1px_--theme(--color-black/4%)] focus:outline-none dark:before:shadow-[0_-1px_--theme(--color-white/6%)]",
            width === "anchor" && "min-w-[max(var(--anchor-width),8rem)]",
            width === "auto" && "min-w-32",
            width === "content" && "w-max min-w-32",
            className
          )}
          {...props}
        >
          <div
            ref={setViewport}
            data-slot="dropdown-menu-viewport"
            data-overflows={overflows || undefined}
            className="no-scrollbar max-h-(--available-height) min-h-0 w-full flex-1 overflow-x-hidden overflow-y-auto overscroll-contain p-1 data-overflows:scroll-fade-y"
          >
            <MenuPopupContext.Provider value={popup}>
              {children}
            </MenuPopupContext.Provider>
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
        "flex cursor-default items-center gap-2 rounded-sm px-2 py-1 text-sm text-foreground outline-none select-none data-highlighted:bg-accent data-highlighted:text-accent-foreground data-inset:ps-8 data-[variant=destructive]:text-destructive-foreground max-md:min-h-9 md:min-h-7 data-disabled:pointer-events-none data-disabled:opacity-64 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4 [&>svg]:-mx-0.5 [&>svg:not([class*='opacity-'])]:opacity-80",
        variant === "navigation" && "aria-[current=page]:bg-accent",
        className
      )}
      {...props}
    />
  )
}

function DropdownMenuSub({
  open: openProp,
  defaultOpen = false,
  onOpenChange,
  ...props
}: MenuPrimitive.SubmenuRoot.Props) {
  const [openState, setOpenState] = React.useState(defaultOpen)
  const open = openProp ?? openState
  const [title, setTitle] = React.useState("")
  const page = React.useMemo<SubmenuPage>(
    () => ({ close: () => setOpenState(false), title }),
    [title]
  )
  return (
    <SubmenuPageContext.Provider value={page}>
      <MenuPrimitive.SubmenuRoot
        data-slot="dropdown-menu-sub"
        open={open}
        onOpenChange={(next, details) => {
          if (next) setTitle(rowName(details.event?.target))
          setOpenState(next)
          onOpenChange?.(next, details)
        }}
        {...props}
      />
    </SubmenuPageContext.Provider>
  )
}

/** The page title: the opening row's words, without its muted value. */
function rowName(target: EventTarget | null | undefined): string {
  const row =
    target instanceof Element
      ? target.closest("[data-slot=dropdown-menu-sub-trigger]")
      : null
  if (!row) return ""
  const copy = row.cloneNode(true) as Element
  copy
    .querySelectorAll("[data-slot=dropdown-menu-sub-trigger-value]")
    .forEach((value) => value.remove())
  return copy.textContent?.trim() ?? ""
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
      // Opens on a press only: a page replaces the menu, so hover cannot.
      openOnHover={false}
      className={cn(
        "flex cursor-default items-center gap-2 rounded-sm px-2 py-1 text-sm text-foreground outline-hidden select-none data-highlighted:bg-accent data-highlighted:text-accent-foreground data-inset:ps-8 max-md:min-h-9 md:min-h-7 data-disabled:pointer-events-none data-disabled:opacity-64 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4 [&>svg:not(:last-child)]:-mx-0.5",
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

/**
 * The page a submenu row opens: laid over its menu at the same place and at
 * least its width, titled with the row's name (or `title`) on a back row.
 */
function DropdownMenuSubContent({
  title,
  children,
  ...props
}: Omit<
  React.ComponentProps<typeof DropdownMenuContent>,
  "anchor" | "side" | "sideOffset" | "align" | "alignOffset" | "width"
> & {
  title?: React.ReactNode
}) {
  const menu = React.useContext(MenuPopupContext)
  const page = React.useContext(SubmenuPageContext)
  // The menu under the page is hidden, so focus moves onto the page.
  const focusOnOpen = React.useCallback((row: HTMLElement | null) => {
    row?.focus({ preventScroll: true })
  }, [])
  return (
    <DropdownMenuContent
      data-slot="dropdown-menu-sub-content"
      anchor={menu}
      side="bottom"
      align="start"
      sideOffset={({ anchor }) => -anchor.height}
      width="anchor"
      {...props}
      onKeyDown={(event) => {
        props.onKeyDown?.(event)
        // Escape steps back one page; the menu's own Escape would close all.
        if (event.key !== "Escape" || event.defaultPrevented) return
        event.preventDefault()
        event.stopPropagation()
        page?.close()
      }}
    >
      <MenuPrimitive.Item
        data-slot="dropdown-menu-page-back"
        ref={focusOnOpen}
        closeOnClick={false}
        onClick={page?.close}
        className="flex cursor-default items-center gap-2 rounded-sm px-2 py-1 text-sm font-medium text-foreground outline-hidden select-none data-highlighted:bg-accent data-highlighted:text-accent-foreground max-md:min-h-9 md:min-h-7 [&_svg]:pointer-events-none [&_svg]:size-4 [&_svg]:shrink-0"
      >
        <HugeiconsIcon
          icon={ArrowLeft01Icon}
          strokeWidth={2}
          className="-ms-0.5 text-muted-foreground rtl:rotate-180"
        />
        <span className="sr-only">Back from</span>{" "}
        <span className="truncate">{title ?? page?.title}</span>
      </MenuPrimitive.Item>
      <DropdownMenuSeparator />
      {children}
    </DropdownMenuContent>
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
        "relative flex cursor-default items-center gap-2 rounded-sm py-1 ps-2 pe-8 text-sm text-foreground outline-hidden select-none data-highlighted:bg-accent data-highlighted:text-accent-foreground data-inset:ps-8 max-md:min-h-9 md:min-h-7 data-disabled:pointer-events-none data-disabled:opacity-64 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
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
        "group/switch-item relative flex cursor-default items-center gap-2 rounded-sm px-2 py-1 text-sm text-foreground outline-hidden select-none data-highlighted:bg-accent data-highlighted:text-accent-foreground max-md:min-h-9 md:min-h-7 data-disabled:pointer-events-none data-disabled:opacity-64 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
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
        "relative flex cursor-default items-center gap-2 rounded-sm py-1 ps-2 pe-8 text-sm text-foreground outline-hidden select-none data-highlighted:bg-accent data-highlighted:text-accent-foreground data-inset:ps-8 max-md:min-h-9 md:min-h-7 data-disabled:pointer-events-none data-disabled:opacity-64 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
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
        "flex min-w-0 cursor-default items-center justify-center gap-1.5 truncate rounded-md px-2 py-1.5 text-xs font-medium text-muted-foreground outline-hidden select-none data-highlighted:text-foreground data-highlighted:ring-2 data-highlighted:ring-ring max-md:min-h-9 data-checked:bg-background data-checked:text-foreground data-checked:shadow-sm/5 dark:data-checked:bg-input data-disabled:pointer-events-none data-disabled:opacity-64 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-3.5",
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
