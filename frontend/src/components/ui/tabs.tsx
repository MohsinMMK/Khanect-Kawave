import type * as React from "react"
import { Tabs as TabsPrimitive } from "@base-ui/react/tabs"
import { Cancel01Icon } from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import { cva, type VariantProps } from "class-variance-authority"
import { cn } from "cn"

function Tabs({
  className,
  orientation = "horizontal",
  ...props
}: TabsPrimitive.Root.Props) {
  return (
    <TabsPrimitive.Root
      data-slot="tabs"
      data-orientation={orientation}
      className={cn(
        "group/tabs flex gap-2 data-horizontal:flex-col",
        className
      )}
      {...props}
    />
  )
}

const tabsListVariants = cva(
  "group/tabs-list inline-flex w-fit max-w-full items-center justify-center-safe overflow-x-auto rounded-full p-1 text-muted-foreground group-data-horizontal/tabs:h-9 group-data-vertical/tabs:h-fit group-data-vertical/tabs:w-fit group-data-vertical/tabs:flex-col group-data-vertical/tabs:overflow-visible group-data-vertical/tabs:rounded-2xl data-[variant=line]:rounded-none max-md:group-data-horizontal/tabs:h-11",
  {
    variants: {
      variant: {
        default: "bg-muted",
        line: "gap-1 bg-transparent",
        "status-filter": "w-fit bg-muted p-0 max-xl:h-11 xl:p-1",
        "scroll-filter":
          "scroll-fade-x [scrollbar-width:none] gap-1 bg-muted [&>button]:min-w-max [&>button]:flex-none",
        narrow: "bg-muted max-[360px]:[&>button]:px-1",
        // Page view switch: the active pill slides between tabs (TabsIndicator).
        toolbar: "relative isolate bg-muted",
        // Register views (Invoices): plain tabs with no container; the active
        // tab keeps a soft highlight that slides between them. No underline:
        // it would hang below the list and let it scroll up and down.
        views:
          "relative isolate [scrollbar-width:none] gap-0.5 rounded-none p-0",
        // Record sections (customer sheet): a full-width 44px bar with no
        // hairline, icon and label per tab, the active tab underlined.
        bar: "w-full [scrollbar-width:none] gap-0 rounded-none bg-transparent p-0 group-data-horizontal/tabs:h-11 max-sm:group-data-horizontal/tabs:h-14",
      },
    },
    defaultVariants: {
      variant: "default",
    },
  }
)

function TabsList({
  className,
  variant = "default",
  children,
  ...props
}: TabsPrimitive.List.Props & VariantProps<typeof tabsListVariants>) {
  return (
    <TabsPrimitive.List
      data-slot="tabs-list"
      data-variant={variant}
      className={cn(tabsListVariants({ variant }), className)}
      {...props}
    >
      {children}
      {variant === "toolbar" || variant === "views" ? <TabsIndicator /> : null}
    </TabsPrimitive.List>
  )
}

/** Sliding active pill; Base UI measures the active tab into CSS variables. */
function TabsIndicator({ className, ...props }: TabsPrimitive.Indicator.Props) {
  return (
    <TabsPrimitive.Indicator
      data-slot="tabs-indicator"
      className={cn(
        "absolute top-(--active-tab-top) left-(--active-tab-left) -z-10 h-(--active-tab-height) w-(--active-tab-width) rounded-full bg-background transition-[left,width] duration-(--duration-moderate) ease-(--ease-standard) dark:border dark:border-input dark:bg-input/30",
        "group-data-[variant=views]/tabs-list:bg-muted dark:group-data-[variant=views]/tabs-list:border-transparent dark:group-data-[variant=views]/tabs-list:bg-muted",
        className
      )}
      {...props}
    />
  )
}

function TabsTrigger({
  className,
  variant = "default",
  ...props
}: TabsPrimitive.Tab.Props & {
  variant?: "default" | "compact-filter" | "role-filter" | "status-filter"
}) {
  return (
    <TabsPrimitive.Tab
      data-slot="tabs-trigger"
      data-variant={variant}
      className={cn(
        "group/tabs-trigger relative inline-flex h-[calc(100%-1px)] flex-1 items-center justify-center gap-2 rounded-full border border-transparent! px-3 py-1 text-sm font-medium whitespace-nowrap text-foreground/60 transition-all group-data-vertical/tabs:w-full group-data-vertical/tabs:justify-start group-data-vertical/tabs:rounded-2xl group-data-vertical/tabs:px-3 group-data-vertical/tabs:py-1.5 hover:text-foreground focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-1 focus-visible:outline-ring disabled:pointer-events-none disabled:opacity-50 has-data-[icon=inline-end]:pe-2 has-data-[icon=inline-start]:ps-2 aria-disabled:pointer-events-none aria-disabled:opacity-50 dark:text-muted-foreground dark:hover:text-foreground [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
        "group-data-[variant=line]/tabs-list:bg-transparent group-data-[variant=line]/tabs-list:data-active:bg-transparent dark:group-data-[variant=line]/tabs-list:data-active:border-transparent dark:group-data-[variant=line]/tabs-list:data-active:bg-transparent",
        "data-active:bg-background data-active:text-foreground dark:data-active:border-input dark:data-active:bg-input/30 dark:data-active:text-foreground",
        "group-data-[variant=toolbar]/tabs-list:data-active:bg-transparent dark:group-data-[variant=toolbar]/tabs-list:data-active:border-transparent dark:group-data-[variant=toolbar]/tabs-list:data-active:bg-transparent",
        "group-data-[variant=views]/tabs-list:h-full group-data-[variant=views]/tabs-list:flex-none group-data-[variant=views]/tabs-list:px-2.5 group-data-[variant=views]/tabs-list:after:hidden group-data-[variant=views]/tabs-list:data-active:bg-transparent dark:group-data-[variant=views]/tabs-list:data-active:border-transparent dark:group-data-[variant=views]/tabs-list:data-active:bg-transparent",
        "group-data-[variant=bar]/tabs-list:h-full group-data-[variant=bar]/tabs-list:min-w-max group-data-[variant=bar]/tabs-list:rounded-none group-data-[variant=bar]/tabs-list:px-3 group-data-[variant=bar]/tabs-list:after:bottom-[-1px] max-sm:group-data-[variant=bar]/tabs-list:min-w-0 max-sm:group-data-[variant=bar]/tabs-list:flex-col max-sm:group-data-[variant=bar]/tabs-list:gap-0.5 max-sm:group-data-[variant=bar]/tabs-list:px-0.5 max-sm:group-data-[variant=bar]/tabs-list:text-xs group-data-[variant=bar]/tabs-list:data-active:bg-transparent group-data-[variant=bar]/tabs-list:data-active:after:opacity-100 dark:group-data-[variant=bar]/tabs-list:data-active:border-transparent dark:group-data-[variant=bar]/tabs-list:data-active:bg-transparent",
        "after:absolute after:bg-foreground after:opacity-0 after:transition-opacity group-data-horizontal/tabs:after:inset-x-0 group-data-horizontal/tabs:after:bottom-[-5px] group-data-horizontal/tabs:after:h-0.5 group-data-vertical/tabs:after:inset-y-0 group-data-vertical/tabs:after:-end-1 group-data-vertical/tabs:after:w-0.5 group-data-[variant=line]/tabs-list:data-active:after:opacity-100",
        variant === "compact-filter" && "gap-1.5 px-2.5",
        variant === "role-filter" &&
          "min-w-0 flex-1 max-[359px]:px-1 max-[359px]:text-xs",
        variant === "status-filter" && "w-11 flex-none px-0 xl:w-auto xl:px-3",
        className
      )}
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
function TabsTriggerRemove({
  onRemove,
  className,
  ...props
}: Omit<React.ComponentProps<"span">, "onClick" | "children"> & {
  onRemove: () => void
}) {
  // Stop the press before Base UI sees it, or the tab would open first.
  const hold = (event: React.SyntheticEvent) => {
    event.preventDefault()
    event.stopPropagation()
  }
  return (
    <span
      data-slot="tabs-trigger-remove"
      aria-hidden="true"
      onPointerDown={hold}
      onMouseDown={hold}
      onClick={(event) => {
        hold(event)
        onRemove()
      }}
      className={cn(
        "-ms-2 inline-flex size-4 w-0 items-center justify-center overflow-hidden rounded-full opacity-0 transition-[width,margin,opacity] duration-(--duration-quick) group-hover/tabs-trigger:-ms-1 group-hover/tabs-trigger:w-4 group-hover/tabs-trigger:opacity-100 hover:bg-foreground/10",
        className
      )}
      {...props}
    >
      <HugeiconsIcon icon={Cancel01Icon} strokeWidth={2} className="size-3" />
    </span>
  )
}

function TabsContent({
  className,
  variant = "default",
  motion = "none",
  ...props
}: TabsPrimitive.Panel.Props & {
  variant?: "default" | "form"
  /** `fade`: the panel fades in each time its tab is chosen. */
  motion?: "none" | "fade"
}) {
  return (
    <TabsPrimitive.Panel
      data-slot="tabs-content"
      data-variant={variant}
      className={cn(
        "flex-1 text-sm outline-none",
        variant === "form" && "flex flex-col gap-4 md:gap-6",
        motion === "fade" &&
          "animate-in duration-(--duration-moderate) ease-(--ease-enter) fade-in-0",
        className
      )}
      {...props}
    />
  )
}

export {
  Tabs,
  TabsList,
  TabsTrigger,
  TabsTriggerRemove,
  TabsContent,
  TabsIndicator,
  tabsListVariants,
}
