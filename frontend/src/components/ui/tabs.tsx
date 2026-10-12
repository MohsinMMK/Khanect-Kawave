import { Tabs as TabsPrimitive } from "@base-ui/react/tabs"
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
  "group/tabs-list inline-flex w-max max-w-full items-center justify-start overflow-x-auto rounded-full p-1 text-muted-foreground group-data-horizontal/tabs:h-9 group-data-vertical/tabs:h-fit group-data-vertical/tabs:w-fit group-data-vertical/tabs:flex-col group-data-vertical/tabs:overflow-visible group-data-vertical/tabs:rounded-2xl data-[variant=line]:rounded-none max-md:group-data-horizontal/tabs:h-11",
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
      {variant === "toolbar" ? <TabsIndicator /> : null}
    </TabsPrimitive.List>
  )
}

/** Sliding active pill; Base UI measures the active tab into CSS variables. */
function TabsIndicator({ className, ...props }: TabsPrimitive.Indicator.Props) {
  return (
    <TabsPrimitive.Indicator
      data-slot="tabs-indicator"
      className={cn(
        "absolute top-(--active-tab-top) left-(--active-tab-left) -z-10 h-(--active-tab-height) w-(--active-tab-width) rounded-full bg-background transition-[left,width] duration-250 ease-[cubic-bezier(0.22,1,0.36,1)] dark:border dark:border-input dark:bg-input/30",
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
        "relative inline-flex h-[calc(100%-1px)] flex-1 items-center justify-center gap-2 rounded-full border border-transparent! px-3 py-1 text-sm font-medium whitespace-nowrap text-foreground/60 transition-all group-data-vertical/tabs:w-full group-data-vertical/tabs:justify-start group-data-vertical/tabs:rounded-2xl group-data-vertical/tabs:px-3 group-data-vertical/tabs:py-1.5 hover:text-foreground focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-1 focus-visible:outline-ring disabled:pointer-events-none disabled:opacity-50 has-data-[icon=inline-end]:pe-2 has-data-[icon=inline-start]:ps-2 aria-disabled:pointer-events-none aria-disabled:opacity-50 dark:text-muted-foreground dark:hover:text-foreground [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
        "group-data-[variant=line]/tabs-list:bg-transparent group-data-[variant=line]/tabs-list:data-active:bg-transparent dark:group-data-[variant=line]/tabs-list:data-active:border-transparent dark:group-data-[variant=line]/tabs-list:data-active:bg-transparent",
        "data-active:bg-background data-active:text-foreground dark:data-active:border-input dark:data-active:bg-input/30 dark:data-active:text-foreground",
        "group-data-[variant=toolbar]/tabs-list:data-active:bg-transparent dark:group-data-[variant=toolbar]/tabs-list:data-active:border-transparent dark:group-data-[variant=toolbar]/tabs-list:data-active:bg-transparent",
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
        motion === "fade" && "animate-in duration-200 fade-in-0",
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
  TabsContent,
  TabsIndicator,
  tabsListVariants,
}
