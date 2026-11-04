"use client"

import { Tabs as TabsPrimitive } from "@base-ui/react/tabs"
import { Cancel01Icon } from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import * as React from "react"
import { cn } from "@/lib/utils"
import {
  type SegmentedControlSize,
  segmentedControlIndicatorSurfaceClassName,
  segmentedControlItemLayoutClassName,
  segmentedControlItemSizeClassNames,
} from "@/components/ui/segmented-control"

/**
 * `default` and `underline` are coss's. The rest are the app's named list
 * shapes:
 * - `toolbar`: a page view switch; the raised pill slides between tabs.
 * - `scroll`: coss's default look for lists that may not fit, such as a
 *   record's sections: tabs keep their own width and the list scrolls sideways
 *   and fades at its edges.
 * - `views`: register views; plain tabs with a flat highlight that slides
 *   between them, scrolling sideways (with edge fades) when they overflow.
 *
 * Tabs are never stretched to fill a row, and the app's lists never use
 * `underline` (owner direction, 4 Nov 2026).
 */
type TabsVariant = "default" | "underline" | "toolbar" | "scroll" | "views"
type TabsSize = SegmentedControlSize

type TabsListState = { size: TabsSize; variant: TabsVariant }

const TabsListContext: React.Context<TabsListState> =
  React.createContext<TabsListState>({ size: "default", variant: "default" })

const tabsListVariantClassNames: Record<TabsVariant, string> = {
  default: "rounded-lg bg-muted p-0.5 text-foreground/72",
  underline:
    "data-[orientation=vertical]:px-1 data-[orientation=horizontal]:py-1 *:data-[slot=tabs-trigger]:hover:bg-accent",
  toolbar: "rounded-lg bg-muted p-0.5 text-foreground/72",
  // The focus ring sits inside each tab, or the scrolling list would clip it.
  scroll:
    "max-w-full justify-start overflow-x-auto overflow-y-hidden rounded-lg bg-muted p-0.5 text-foreground/72 scroll-fade-x [scrollbar-width:none] [&>button]:min-w-max [&>button]:flex-none [&>button]:grow-0 [&>button]:focus-visible:ring-inset",
  // No underline here: it would hang below the list and let it scroll up
  // and down.
  views:
    "max-w-full justify-start gap-0.5 overflow-x-auto overflow-y-hidden rounded-none bg-transparent p-0 scroll-fade-x [scrollbar-width:none]",
}

/** Per-shape tab classes, for shapes that do not use the segmented sizes. */
const tabsTriggerVariantClassNames: Partial<Record<TabsVariant, string>> = {
  views:
    "grow-0 flex-none px-[calc(--spacing(2.5)-1px)] focus-visible:ring-inset max-md:h-11 md:h-8",
}

export function Tabs({
  className,
  ...props
}: TabsPrimitive.Root.Props): React.ReactElement {
  return (
    <TabsPrimitive.Root
      className={cn(
        "flex flex-col gap-2 data-[orientation=vertical]:flex-row",
        className
      )}
      data-slot="tabs"
      {...props}
    />
  )
}

export function TabsList({
  variant = "default",
  size = "default",
  className,
  children,
  ...props
}: TabsPrimitive.List.Props & {
  size?: TabsSize
  variant?: TabsVariant
}): React.ReactElement {
  const contextValue: TabsListState = React.useMemo(
    () => ({ size, variant }),
    [size, variant]
  )

  return (
    <TabsPrimitive.List
      className={cn(
        "relative z-0 flex w-fit items-center justify-center gap-x-0.5 text-muted-foreground",
        "data-[orientation=vertical]:flex-col",
        tabsListVariantClassNames[variant],
        className
      )}
      data-size={size}
      data-slot="tabs-list"
      data-variant={variant}
      {...props}
    >
      <TabsListContext.Provider value={contextValue}>
        {children}
      </TabsListContext.Provider>
      <TabsPrimitive.Indicator
        className={cn(
          // Anchored to the left in both directions: in right to left, Base UI's
          // --active-tab-right is wrong once the list can scroll sideways.
          "absolute bottom-0 left-0 h-(--active-tab-height) w-(--active-tab-width) translate-x-(--active-tab-left) -translate-y-(--active-tab-bottom) transition-[width,translate] duration-(--duration-moderate) ease-(--ease-standard) motion-reduce:transition-none",
          variant === "underline"
            ? "z-10 bg-primary data-[orientation=horizontal]:h-0.5 data-[orientation=horizontal]:translate-y-px data-[orientation=vertical]:w-0.5 data-[orientation=vertical]:-translate-x-px rtl:data-[orientation=vertical]:translate-x-px"
            : variant === "views"
              ? "-z-1 rounded-md bg-muted"
              : cn("-z-1", segmentedControlIndicatorSurfaceClassName)
        )}
        data-slot="tabs-indicator"
      />
    </TabsPrimitive.List>
  )
}

export function TabsTab({
  className,
  size,
  ...props
}: TabsPrimitive.Tab.Props & {
  size?: TabsSize
}): React.ReactElement {
  const list: TabsListState = React.useContext(TabsListContext)
  const resolvedSize: TabsSize = size ?? list.size
  const variantClassName: string | undefined =
    tabsTriggerVariantClassNames[list.variant]

  return (
    <TabsPrimitive.Tab
      className={cn(
        "group/tabs-trigger relative flex shrink-0 grow cursor-pointer items-center justify-center rounded-md border border-transparent text-base font-medium whitespace-nowrap transition-[color,background-color,box-shadow] outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring data-[orientation=vertical]:w-full data-[orientation=vertical]:justify-start max-md:min-w-11 sm:text-sm data-disabled:pointer-events-none data-disabled:opacity-64 data-active:text-foreground",
        segmentedControlItemLayoutClassName,
        variantClassName ?? segmentedControlItemSizeClassNames[resolvedSize],
        className
      )}
      data-size={resolvedSize}
      data-slot="tabs-trigger"
      {...props}
    />
  )
}

/**
 * The remove mark inside a `views` tab: it slides in while the tab is hovered
 * and removes the tab without opening it. It is a pointer shortcut only, so
 * it stays out of the accessibility tree; keyboard users press Delete on the
 * focused tab (the trigger sets `aria-keyshortcuts`) or use the view picker.
 */
export function TabsTriggerRemove({
  onRemove,
  className,
  ...props
}: Omit<React.ComponentProps<"span">, "onClick" | "children"> & {
  onRemove: () => void
}): React.ReactElement {
  // Stop the press before Base UI sees it, or the tab would open first.
  const hold = (event: React.SyntheticEvent): void => {
    event.preventDefault()
    event.stopPropagation()
  }
  return (
    <span
      aria-hidden="true"
      className={cn(
        "-ms-2 inline-flex size-4 w-0 items-center justify-center overflow-hidden rounded-sm opacity-0 transition-[width,margin,opacity] duration-(--duration-quick) group-hover/tabs-trigger:-ms-1 group-hover/tabs-trigger:w-4 group-hover/tabs-trigger:opacity-100 hover:bg-foreground/10",
        className
      )}
      data-slot="tabs-trigger-remove"
      onClick={(event) => {
        hold(event)
        onRemove()
      }}
      onMouseDown={hold}
      onPointerDown={hold}
      {...props}
    >
      <HugeiconsIcon className="size-3" icon={Cancel01Icon} strokeWidth={2} />
    </span>
  )
}

export function TabsPanel({
  className,
  variant = "default",
  motion = "none",
  ...props
}: TabsPrimitive.Panel.Props & {
  /** `form`: the panel is a stack of fields with the form gap. */
  variant?: "default" | "form"
  /** `fade`: the panel fades in each time its tab is chosen. */
  motion?: "none" | "fade"
}): React.ReactElement {
  return (
    <TabsPrimitive.Panel
      className={cn(
        "flex-1 text-sm outline-none",
        variant === "form" && "flex flex-col gap-4 md:gap-6",
        motion === "fade" &&
          "animate-in duration-(--duration-moderate) ease-(--ease-enter) fade-in-0",
        className
      )}
      data-slot="tabs-content"
      data-variant={variant}
      {...props}
    />
  )
}

export {
  TabsPrimitive,
  TabsTab as TabsTrigger,
  TabsPanel as TabsContent,
  type TabsSize,
  type TabsVariant,
}
