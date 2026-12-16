"use client"

import * as React from "react"
import { mergeProps } from "@base-ui/react/merge-props"
import { useRender } from "@base-ui/react/use-render"
import { cva, type VariantProps } from "class-variance-authority"
import { cn } from "cn"

import { useIsMobile } from "@/hooks/use-mobile"
import { useT } from "@/lib/i18n/i18n"
import { Button } from "@/components/ui/button"
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import { HugeiconsIcon } from "@hugeicons/react"
import { SidebarLeftIcon } from "@hugeicons/core-free-icons"

const SIDEBAR_COOKIE_NAME = "sidebar_state"
const SIDEBAR_COOKIE_MAX_AGE = 60 * 60 * 24 * 7
const SIDEBAR_WIDTH = "16rem"
const SIDEBAR_WIDTH_MOBILE = "18rem"
const SIDEBAR_WIDTH_ICON = "3.5rem"
const SIDEBAR_KEYBOARD_SHORTCUT = "b"

/**
 * A sidebar whose open width can be dragged on a computer: its width in rem,
 * the range, and where a finished drag or key press is saved.
 */
type SidebarResize = {
  width: number
  min: number
  max: number
  onWidthChange: (width: number) => void
}

/**
 * The CSS width of a dragged sidebar: never more than half the window. The
 * frame sets it as `--sidebar-width`; a drag updates it in place.
 */
function resizableSidebarWidth(width: number): string {
  return `min(${width}rem, 50vw)`
}

type SidebarContextProps = {
  resize: SidebarResize | null
  state: "expanded" | "collapsed"
  open: boolean
  setOpen: (open: boolean) => void
  openMobile: boolean
  setOpenMobile: (open: boolean) => void
  isMobile: boolean
  toggleSidebar: () => void
}

const SidebarContext = React.createContext<SidebarContextProps | null>(null)

function useSidebar() {
  const context = React.useContext(SidebarContext)
  if (!context) {
    throw new Error("useSidebar must be used within a SidebarProvider.")
  }

  return context
}

/** On a computer with the sidebar closed to its icons. */
function useSidebarFolded(): boolean {
  const { isMobile, state } = useSidebar()
  return !isMobile && state === "collapsed"
}

function SidebarProvider({
  defaultOpen = true,
  open: openProp,
  onOpenChange: setOpenProp,
  resize = null,
  className,
  style,
  children,
  ...props
}: React.ComponentProps<"div"> & {
  defaultOpen?: boolean
  open?: boolean
  onOpenChange?: (open: boolean) => void
  /** Lets the rail drag the open sidebar's width (it sets `--sidebar-width`). */
  resize?: SidebarResize | null
}) {
  const isMobile = useIsMobile()
  const [openMobile, setOpenMobile] = React.useState(false)

  // This is the internal state of the sidebar.
  // We use openProp and setOpenProp for control from outside the component.
  const [_open, _setOpen] = React.useState(defaultOpen)
  const open = openProp ?? _open
  const setOpen = React.useCallback(
    (value: boolean | ((value: boolean) => boolean)) => {
      const openState = typeof value === "function" ? value(open) : value
      if (setOpenProp) {
        setOpenProp(openState)
      } else {
        _setOpen(openState)
      }

      // This sets the cookie to keep the sidebar state.
      document.cookie = `${SIDEBAR_COOKIE_NAME}=${openState}; path=/; max-age=${SIDEBAR_COOKIE_MAX_AGE}`
    },
    [setOpenProp, open]
  )

  // Helper to toggle the sidebar.
  const toggleSidebar = React.useCallback(() => {
    return isMobile ? setOpenMobile((open) => !open) : setOpen((open) => !open)
  }, [isMobile, setOpen, setOpenMobile])

  // Adds a keyboard shortcut to toggle the sidebar.
  React.useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (
        event.key === SIDEBAR_KEYBOARD_SHORTCUT &&
        (event.metaKey || event.ctrlKey)
      ) {
        event.preventDefault()
        toggleSidebar()
      }
    }

    window.addEventListener("keydown", handleKeyDown)
    return () => window.removeEventListener("keydown", handleKeyDown)
  }, [toggleSidebar])

  // We add a state so that we can do data-state="expanded" or "collapsed".
  // This makes it easier to style the sidebar with Tailwind classes.
  const state = open ? "expanded" : "collapsed"

  const contextValue = React.useMemo<SidebarContextProps>(
    () => ({
      resize,
      state,
      open,
      setOpen,
      isMobile,
      openMobile,
      setOpenMobile,
      toggleSidebar,
    }),
    [
      resize,
      state,
      open,
      setOpen,
      isMobile,
      openMobile,
      setOpenMobile,
      toggleSidebar,
    ]
  )

  return (
    <SidebarContext.Provider value={contextValue}>
      <div
        data-slot="sidebar-wrapper"
        style={
          {
            "--sidebar-width": SIDEBAR_WIDTH,
            "--sidebar-width-icon": SIDEBAR_WIDTH_ICON,
            ...style,
          } as React.CSSProperties
        }
        className={cn(
          "group/sidebar-wrapper flex min-h-svh w-full has-data-[variant=inset]:bg-sidebar",
          className
        )}
        {...props}
      >
        {children}
      </div>
    </SidebarContext.Provider>
  )
}

function Sidebar({
  side = "left",
  variant = "sidebar",
  collapsible = "offcanvas",
  printHidden = false,
  mobileWidth = SIDEBAR_WIDTH_MOBILE,
  className,
  children,
  dir,
  ...props
}: React.ComponentProps<"div"> & {
  side?: "left" | "right"
  /** `frame`: the page sits in a rounded frame (see `SidebarInset`); the
   * sidebar drops its edge border and its content starts on the frame's
   * 8px top gutter. */
  variant?: "sidebar" | "floating" | "inset" | "frame"
  collapsible?: "offcanvas" | "icon" | "none"
  printHidden?: boolean
  /** The phone sheet's width; the sheet is portalled, so it is set here. */
  mobileWidth?: string
}) {
  const { isMobile, state, openMobile, setOpenMobile } = useSidebar()

  if (collapsible === "none") {
    return (
      <div
        data-slot="sidebar"
        className={cn(
          "flex h-full w-(--sidebar-width) flex-col bg-sidebar text-sidebar-foreground",
          printHidden && "no-print",
          className
        )}
        {...props}
      >
        {children}
      </div>
    )
  }

  if (isMobile) {
    return (
      <Sheet open={openMobile} onOpenChange={setOpenMobile} {...props}>
        <SheetContent
          dir={dir}
          data-sidebar="sidebar"
          data-slot="sidebar"
          data-mobile="true"
          className={cn(
            "w-(--sidebar-width) bg-sidebar p-0 text-sidebar-foreground",
            printHidden && "no-print"
          )}
          style={
            {
              "--sidebar-width": mobileWidth,
              "--sidebar-width-icon": SIDEBAR_WIDTH_ICON,
            } as React.CSSProperties
          }
          side={side}
          showCloseButton={false}
        >
          <SheetHeader className="sr-only">
            <SheetTitle>Sidebar</SheetTitle>
            <SheetDescription>Displays the mobile sidebar.</SheetDescription>
          </SheetHeader>
          <div className="flex h-full w-full flex-col">{children}</div>
        </SheetContent>
      </Sheet>
    )
  }

  return (
    <div
      className="group peer hidden text-sidebar-foreground md:block"
      data-state={state}
      data-collapsible={state === "collapsed" ? collapsible : ""}
      data-variant={variant}
      data-side={side}
      data-slot="sidebar"
    >
      {/* This is what handles the sidebar gap on desktop */}
      <div
        data-slot="sidebar-gap"
        className={cn(
          "relative w-(--sidebar-width) bg-transparent transition-[width] duration-(--duration-moderate) ease-(--ease-standard) in-data-resizing:transition-none",
          "group-data-[collapsible=offcanvas]:w-0",
          "group-data-[side=right]:rotate-180",
          variant === "floating" || variant === "inset"
            ? "group-data-[collapsible=icon]:w-[calc(var(--sidebar-width-icon)+(--spacing(4)))]"
            : "group-data-[collapsible=icon]:w-(--sidebar-width-icon)"
        )}
      />
      <div
        data-slot="sidebar-container"
        data-side={side}
        className={cn(
          "fixed inset-y-0 z-10 hidden h-svh w-(--sidebar-width) transition-[left,right,width] duration-(--duration-moderate) ease-(--ease-standard) in-data-resizing:transition-none data-[side=left]:left-0 data-[side=left]:group-data-[collapsible=offcanvas]:left-[calc(var(--sidebar-width)*-1)] data-[side=right]:right-0 data-[side=right]:group-data-[collapsible=offcanvas]:right-[calc(var(--sidebar-width)*-1)] md:flex",
          // Adjust the padding for floating and inset variants.
          variant === "floating" || variant === "inset"
            ? "p-2 group-data-[collapsible=icon]:w-[calc(var(--sidebar-width-icon)+(--spacing(4))+2px)]"
            : variant === "frame"
              ? "group-data-[collapsible=icon]:w-(--sidebar-width-icon)"
              : // Physical borders: the shell already flips `side` for Arabic.
                "group-data-[collapsible=icon]:w-(--sidebar-width-icon) group-data-[side=left]:border-r group-data-[side=right]:border-l",
          printHidden && "no-print",
          className
        )}
        {...props}
      >
        <div
          data-sidebar="sidebar"
          data-slot="sidebar-inner"
          className="flex size-full flex-col bg-sidebar group-data-[variant=floating]:rounded-lg group-data-[variant=floating]:border group-data-[variant=floating]:border-sidebar-border group-data-[variant=floating]:shadow-sm/5 group-data-[variant=frame]:py-2"
        >
          {children}
        </div>
      </div>
    </div>
  )
}

function SidebarTrigger({
  className,
  onClick,
  printHidden = false,
  ...props
}: React.ComponentProps<typeof Button> & { printHidden?: boolean }) {
  const { toggleSidebar } = useSidebar()
  const t = useT()

  return (
    <Button
      data-sidebar="trigger"
      data-slot="sidebar-trigger"
      variant="ghost"
      size="icon"
      className={cn(printHidden && "no-print", className)}
      onClick={(event) => {
        onClick?.(event)
        toggleSidebar()
      }}
      {...props}
    >
      <HugeiconsIcon
        icon={SidebarLeftIcon}
        strokeWidth={2}
        className="rtl:rotate-180"
      />
      <span className="sr-only">{t("shell.sidebarToggle")}</span>
    </Button>
  )
}

/** How far a press may move before it counts as a drag instead of a click. */
const RAIL_DRAG_THRESHOLD_PX = 3
/** One arrow-key press on the resize handle, in rem. */
const RAIL_KEY_STEP = 1

function rootFontSizePx(): number {
  const size = Number.parseFloat(
    window.getComputedStyle(document.documentElement).fontSize
  )
  return Number.isFinite(size) && size > 0 ? size : 16
}

/** The widest a dragged sidebar may be in this window, in rem. */
function railMaxWidth(resize: SidebarResize): number {
  // On the quarter-rem step, as a saved width must be.
  const halfWindow =
    Math.floor((window.innerWidth / 2 / rootFontSizePx()) * 4) / 4
  return Math.max(resize.min, Math.min(resize.max, halfWindow))
}

function clampRailWidth(resize: SidebarResize, width: number): number {
  const stepped = Math.round(width * 4) / 4
  return Math.min(railMaxWidth(resize), Math.max(resize.min, stepped))
}

/**
 * The sidebar's edge. A click opens or closes the sidebar. Where the frame
 * lets the width be dragged (`SidebarProvider resize`), the open sidebar's
 * edge is also a window splitter: drag it, or focus it and press ←/→ (Home
 * and End for the narrowest and widest); Enter still opens and closes.
 */
function SidebarRail({ className, ...props }: React.ComponentProps<"div">) {
  const { toggleSidebar, resize, state } = useSidebar()
  const t = useT()
  const drag = React.useRef<{
    startX: number
    startWidth: number
    width: number
    moved: boolean
    wrapper: HTMLElement | null
    direction: 1 | -1
  } | null>(null)
  const suppressClick = React.useRef(false)
  // The edge's place and hover line, shared by the click and drag forms.
  const railClasses =
    "absolute inset-y-0 z-20 hidden w-4 transition-all ease-(--ease-standard) group-data-[side=left]:-right-4 group-data-[side=right]:left-0 after:absolute after:inset-y-0 after:start-1/2 after:w-[2px] hover:after:bg-sidebar-border sm:flex ltr:-translate-x-1/2 rtl:-translate-x-1/2"

  if (!resize || state === "collapsed") {
    return (
      <button
        data-sidebar="rail"
        data-slot="sidebar-rail"
        aria-label={t("shell.sidebarToggle")}
        tabIndex={-1}
        onClick={toggleSidebar}
        title={t("shell.sidebarToggle")}
        className={cn(
          railClasses,
          "in-data-[side=left]:cursor-w-resize in-data-[side=right]:cursor-e-resize rtl:in-data-[side=left]:cursor-e-resize rtl:in-data-[side=right]:cursor-w-resize",
          "[[data-side=left][data-state=collapsed]_&]:cursor-e-resize rtl:[[data-side=left][data-state=collapsed]_&]:cursor-w-resize [[data-side=right][data-state=collapsed]_&]:cursor-w-resize rtl:[[data-side=right][data-state=collapsed]_&]:cursor-e-resize",
          "group-data-[collapsible=offcanvas]:translate-x-0 group-data-[collapsible=offcanvas]:after:start-full hover:group-data-[collapsible=offcanvas]:bg-sidebar rtl:group-data-[collapsible=offcanvas]:-translate-x-0",
          "[[data-side=left][data-collapsible=offcanvas]_&]:-end-2",
          "[[data-side=right][data-collapsible=offcanvas]_&]:-start-2",
          className
        )}
        {...(props as React.ComponentProps<"button">)}
      />
    )
  }

  const showWidth = (wrapper: HTMLElement | null, width: number) => {
    wrapper?.style.setProperty("--sidebar-width", resizableSidebarWidth(width))
  }

  const onPointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return
    const side = event.currentTarget
      .closest("[data-slot=sidebar]")
      ?.getAttribute("data-side")
    drag.current = {
      startX: event.clientX,
      startWidth: resize.width,
      width: resize.width,
      moved: false,
      wrapper: event.currentTarget.closest<HTMLElement>(
        "[data-slot=sidebar-wrapper]"
      ),
      direction: side === "right" ? -1 : 1,
    }
    event.currentTarget.setPointerCapture?.(event.pointerId)
  }

  const onPointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    const current = drag.current
    if (!current) return
    const deltaPx = event.clientX - current.startX
    if (!current.moved && Math.abs(deltaPx) < RAIL_DRAG_THRESHOLD_PX) return
    if (!current.moved) {
      current.moved = true
      current.wrapper?.setAttribute("data-resizing", "")
    }
    current.width = clampRailWidth(
      resize,
      current.startWidth + (current.direction * deltaPx) / rootFontSizePx()
    )
    showWidth(current.wrapper, current.width)
  }

  const endDrag = (event: React.PointerEvent<HTMLDivElement>) => {
    const current = drag.current
    drag.current = null
    if (!current) return
    event.currentTarget.releasePointerCapture?.(event.pointerId)
    if (!current.moved) return
    current.wrapper?.removeAttribute("data-resizing")
    // The click that ends a drag must not also close the sidebar. A cancelled
    // drag is followed by no click, so it suppresses nothing.
    if (event.type === "pointerup") suppressClick.current = true
    if (current.width !== resize.width) resize.onWidthChange(current.width)
  }

  const onClick = () => {
    if (suppressClick.current) {
      suppressClick.current = false
      return
    }
    toggleSidebar()
  }

  const onKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    const side = event.currentTarget
      .closest("[data-slot=sidebar]")
      ?.getAttribute("data-side")
    // ArrowRight widens a left sidebar; on the right (Arabic) it narrows.
    const outward = side === "right" ? "ArrowLeft" : "ArrowRight"
    const inward = side === "right" ? "ArrowRight" : "ArrowLeft"
    let next: number | null = null
    if (event.key === outward) next = resize.width + RAIL_KEY_STEP
    else if (event.key === inward) next = resize.width - RAIL_KEY_STEP
    else if (event.key === "Home") next = resize.min
    else if (event.key === "End") next = railMaxWidth(resize)
    else if (event.key === "Enter" || event.key === " ") {
      event.preventDefault()
      toggleSidebar()
      return
    }
    if (next === null) return
    event.preventDefault()
    const width = clampRailWidth(resize, next)
    if (width !== resize.width) resize.onWidthChange(width)
  }

  return (
    <div
      data-sidebar="rail"
      data-slot="sidebar-rail"
      role="separator"
      aria-orientation="vertical"
      aria-label={t("shell.sidebarResize")}
      aria-valuenow={resize.width}
      aria-valuemin={resize.min}
      aria-valuemax={resize.max}
      tabIndex={0}
      title={t("shell.sidebarResize")}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={endDrag}
      onPointerCancel={endDrag}
      onClick={onClick}
      onKeyDown={onKeyDown}
      className={cn(
        railClasses,
        "cursor-col-resize touch-none outline-hidden",
        // A grip pill on hover, focus and while dragging.
        "before:absolute before:start-1/2 before:top-1/2 before:hidden before:h-8 before:w-1 before:-translate-x-1/2 before:-translate-y-1/2 before:rounded-full before:bg-sidebar-border hover:before:block focus-visible:before:block focus-visible:after:bg-sidebar-ring in-data-resizing:before:block in-data-resizing:after:bg-sidebar-border rtl:before:translate-x-1/2",
        className
      )}
      {...props}
    />
  )
}

function SidebarInset({
  className,
  variant = "default",
  children,
  ...props
}: React.ComponentProps<"div"> & {
  variant?: "default" | "mobile-dock"
}) {
  return (
    <div
      data-slot="sidebar-inset"
      className={cn(
        "relative flex w-full flex-1 flex-col bg-background md:peer-data-[variant=inset]:m-2 md:peer-data-[variant=inset]:ms-0 md:peer-data-[variant=inset]:rounded-xl md:peer-data-[variant=inset]:shadow-sm/5 md:peer-data-[variant=inset]:peer-data-[state=collapsed]:ms-2",
        // Beside a `frame` sidebar the page keeps the window's scroll and a
        // fixed overlay draws the frame over it: an 8px gutter in the
        // sidebar colour on the top, end and bottom with rounded corners,
        // following the sidebar's width as it collapses.
        "[--sidebar-frame-start:var(--sidebar-width)] peer-data-[state=collapsed]:[--sidebar-frame-start:var(--sidebar-width-icon)] md:peer-data-[variant=frame]:py-2 md:peer-data-[variant=frame]:pe-2 md:peer-data-[variant=frame]:[&>[data-slot=sidebar-frame]]:block",
        variant === "mobile-dock" && "mobile-dock-content",
        className
      )}
      {...props}
    >
      <div
        data-slot="sidebar-frame"
        aria-hidden="true"
        className="no-print pointer-events-none fixed inset-y-0 start-(--sidebar-frame-start) end-(--app-aside-space,0px) z-30 hidden overflow-hidden transition-[inset-inline-start] duration-(--duration-moderate) ease-(--ease-standard) in-data-resizing:transition-none"
      >
        {/* It ends where an agent docked beside the page begins. */}
        {/* No hairline: it showed as a grey line along the top and bottom, so the gutter alone draws the edge. */}
        <div className="absolute inset-y-2 start-0 end-2 rounded-xl shadow-[0_0_0_100vmax_var(--sidebar)]" />
      </div>
      {children}
    </div>
  )
}

function SidebarHeader({
  className,
  size = "default",
  ...props
}: React.ComponentProps<"div"> & {
  /** `compact`: rows on the rail's step (4px gaps), like a compact group. */
  size?: "default" | "compact"
}) {
  return (
    <div
      data-slot="sidebar-header"
      data-sidebar="header"
      data-size={size}
      className={cn(
        "flex flex-col gap-2 p-2",
        size === "compact" && "gap-1 pb-1",
        className
      )}
      {...props}
    />
  )
}

function SidebarFooter({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="sidebar-footer"
      data-sidebar="footer"
      className={cn("flex flex-col gap-2 p-2", className)}
      {...props}
    />
  )
}

function SidebarContent({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="sidebar-content"
      data-sidebar="content"
      className={cn(
        "no-scrollbar flex min-h-0 flex-1 flex-col gap-2 overflow-auto group-data-[collapsible=icon]:overflow-hidden",
        className
      )}
      {...props}
    />
  )
}

function SidebarGroup({
  className,
  size = "default",
  ...props
}: React.ComponentProps<"div"> & { size?: "default" | "compact" }) {
  return (
    <div
      data-slot="sidebar-group"
      data-sidebar="group"
      data-size={size}
      className={cn(
        "relative flex w-full min-w-0 flex-col p-2",
        // Rows sit on the rail's step (44px rows, 4px gaps), so a heading is
        // one row tall and the next group starts on the next step.
        size === "compact" &&
          "gap-1 pt-0 pb-1 [&>[data-sidebar=group-label]]:h-11",
        className
      )}
      {...props}
    />
  )
}

function SidebarGroupLabel({
  className,
  render,
  size = "default",
  ...props
}: useRender.ComponentProps<"div"> &
  React.ComponentProps<"div"> & {
    /**
     * `lead`: the panel's main group (Home's Sell), a step up the text scale
     * so it reads as the heading the other groups sit under; it leaves room
     * for two heading actions (+ and its menu).
     */
    size?: "default" | "lead"
  }) {
  return useRender({
    defaultTagName: "div",
    props: mergeProps<"div">(
      {
        className: cn(
          "flex h-8 shrink-0 items-center rounded-lg px-3 text-xs font-medium text-sidebar-foreground ring-sidebar-ring outline-hidden transition-[margin,opacity] duration-(--duration-moderate) ease-(--ease-standard) group-data-[collapsible=icon]:-mt-8 group-data-[collapsible=icon]:opacity-0 focus-visible:ring-2 [&>svg]:size-4 [&>svg]:shrink-0",
          size === "lead" && "pe-16 text-sm font-semibold",
          className
        ),
      },
      props
    ),
    render,
    state: {
      slot: "sidebar-group-label",
      sidebar: "group-label",
    },
  })
}

/**
 * A group heading's own action, such as "+": the 24px target of a row's
 * action, centred on the heading at the group's end. A closed sidebar has
 * no heading, so the action goes with it.
 */
function SidebarGroupAction({
  className,
  render,
  ...props
}: useRender.ComponentProps<"button"> & React.ComponentProps<"button">) {
  return useRender({
    defaultTagName: "button",
    props: mergeProps<"button">(
      {
        className: cn(
          "absolute end-3.5 top-3.5 flex aspect-square w-6 items-center justify-center rounded-lg p-0 text-sidebar-foreground ring-sidebar-ring outline-hidden transition-transform group-data-[collapsible=icon]:hidden after:absolute after:-inset-3 hover:bg-sidebar-accent hover:text-sidebar-accent-foreground focus-visible:ring-2 in-data-[size=compact]:top-2.5 aria-expanded:bg-sidebar-accent md:after:hidden [&>svg]:size-4 [&>svg]:shrink-0",
          className
        ),
      },
      props
    ),
    render,
    state: {
      slot: "sidebar-group-action",
      sidebar: "group-action",
    },
  })
}

function SidebarGroupContent({
  className,
  ...props
}: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="sidebar-group-content"
      data-sidebar="group-content"
      className={cn("w-full text-sm", className)}
      {...props}
    />
  )
}

function SidebarMenu({ className, ...props }: React.ComponentProps<"ul">) {
  return (
    <ul
      data-slot="sidebar-menu"
      data-sidebar="menu"
      // 44px rows on a 48px step, shared with the rail (docs/workspaces.md).
      className={cn("flex w-full min-w-0 flex-col gap-1", className)}
      {...props}
    />
  )
}

function SidebarMenuItem({
  className,
  held = false,
  ...props
}: React.ComponentProps<"li"> & {
  /** Being dragged to a new place: see-through and above its neighbours. */
  held?: boolean
}) {
  return (
    <li
      data-slot="sidebar-menu-item"
      data-sidebar="menu-item"
      data-held={held || undefined}
      className={cn(
        "group/menu-item relative data-held:z-10 data-held:opacity-50",
        className
      )}
      {...props}
    />
  )
}

const sidebarMenuButtonVariants = cva(
  "peer/menu-button group/menu-button flex w-full items-center gap-2 overflow-hidden rounded-lg px-3 py-2 text-start text-sm ring-sidebar-ring outline-hidden transition-[width,height,padding] group-has-data-[sidebar=menu-action]/menu-item:pe-8 group-has-[[data-sidebar=menu-action]~[data-sidebar=menu-action]]/menu-item:pe-14 group-data-[collapsible=icon]:size-8! group-data-[collapsible=icon]:p-2! hover:bg-sidebar-accent hover:text-sidebar-accent-foreground focus-visible:ring-2 active:bg-sidebar-accent active:text-sidebar-accent-foreground disabled:pointer-events-none disabled:opacity-50 aria-disabled:pointer-events-none aria-disabled:opacity-50 data-open:text-sidebar-foreground data-open:hover:bg-sidebar-accent data-open:hover:text-sidebar-accent-foreground data-active:bg-sidebar-accent data-active:font-medium data-active:text-sidebar-accent-foreground [&_svg]:size-4 [&_svg]:shrink-0 [&>span:last-child]:truncate",
  {
    variants: {
      variant: {
        default: "hover:bg-sidebar-accent hover:text-sidebar-accent-foreground",
        outline:
          "bg-background shadow-[0_0_0_1px_var(--sidebar-border)] hover:bg-sidebar-accent hover:text-sidebar-accent-foreground hover:shadow-[0_0_0_1px_var(--sidebar-accent)]",
      },
      // Navigation rows stay in the muted sidebar text until hovered, open or
      // active, so the current place stands out (owner direction, 18 Oct
      // 2026). That token is already muted to the contrast limit: no opacity.
      size: {
        default: "h-11 text-sm text-sidebar-foreground",
        sm: "h-8 text-xs text-sidebar-foreground",
        lg: "h-14 px-3 text-sm group-data-[collapsible=icon]:p-0!",
        // The shop and account rows at the panel's top and foot: a mark,
        // two lines and a chevron in one 44px row.
        // Closed to icons (`sidebar-closed-width`), the mark alone stays.
        account:
          "h-11 gap-2.5 px-1.5 text-sm text-sidebar-foreground group-data-[collapsible=icon]:size-11! group-data-[collapsible=icon]:justify-center group-data-[collapsible=icon]:p-0!",
        // A page row in a two-column sidebar's panel: icon and words, and the
        // icon alone at the rows' full size when the sidebar is closed. The
        // words stay for screen readers.
        panel:
          "h-11 text-sm text-sidebar-foreground group-data-[collapsible=icon]:size-11! group-data-[collapsible=icon]:justify-center group-data-[collapsible=icon]:p-0! group-data-[collapsible=icon]:[&>span]:sr-only",
        // A section button in that sidebar's rail: the icon over its name, on
        // the same 44px row as the panel rows beside it, open or closed.
        rail: "h-11 w-16 flex-col justify-center gap-0.5 p-0 text-3xs leading-tight text-sidebar-foreground group-data-[collapsible=icon]:size-11! group-data-[collapsible=icon]:w-16! group-data-[collapsible=icon]:p-0! [&>span]:max-w-full",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  }
)

function SidebarMenuButton({
  render,
  isActive = false,
  variant = "default",
  size = "default",
  tooltip,
  className,
  ...props
}: useRender.ComponentProps<"button"> &
  React.ComponentProps<"button"> & {
    isActive?: boolean
    tooltip?: string | React.ComponentProps<typeof TooltipContent>
  } & VariantProps<typeof sidebarMenuButtonVariants>) {
  const { isMobile, state } = useSidebar()
  const comp = useRender({
    defaultTagName: "button",
    props: mergeProps<"button">(
      {
        className: cn(sidebarMenuButtonVariants({ variant, size }), className),
      },
      props
    ),
    render: !tooltip ? render : <TooltipTrigger render={render} />,
    state: {
      slot: "sidebar-menu-button",
      sidebar: "menu-button",
      size,
      active: isActive,
    },
  })

  if (!tooltip) {
    return comp
  }

  if (typeof tooltip === "string") {
    tooltip = {
      children: tooltip,
    }
  }

  return (
    <Tooltip>
      {comp}
      <TooltipContent
        side="right"
        align="center"
        hidden={state !== "collapsed" || isMobile}
        {...tooltip}
      />
    </Tooltip>
  )
}

function SidebarMenuAction({
  className,
  render,
  showOnHover = false,
  ...props
}: useRender.ComponentProps<"button"> &
  React.ComponentProps<"button"> & {
    showOnHover?: boolean
  }) {
  return useRender({
    defaultTagName: "button",
    props: mergeProps<"button">(
      {
        // 24px, the smallest target WCAG 2.5.8 allows, centred where the
        // 20px preset button sat, so a menu ▾ beside a row's button passes.
        className: cn(
          "absolute end-1.5 top-2.5 flex aspect-square w-6 items-center justify-center rounded-lg p-0 text-sidebar-foreground ring-sidebar-ring outline-hidden transition-transform group-data-[collapsible=icon]:hidden peer-hover/menu-button:text-sidebar-accent-foreground peer-data-[size=lg]/menu-button:top-4 peer-data-[size=sm]/menu-button:top-1 after:absolute after:-inset-3 hover:bg-sidebar-accent hover:text-sidebar-accent-foreground focus-visible:ring-2 md:after:hidden [&>svg]:size-4 [&>svg]:shrink-0",
          showOnHover &&
            "group-focus-within/menu-item:opacity-100 group-hover/menu-item:opacity-100 peer-data-active/menu-button:text-sidebar-accent-foreground aria-expanded:opacity-100 md:opacity-0 md:pointer-coarse:opacity-100",
          className
        ),
      },
      props
    ),
    render,
    state: {
      slot: "sidebar-menu-action",
      sidebar: "menu-action",
    },
  })
}

export {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupAction,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarInset,
  SidebarMenu,
  SidebarMenuAction,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarProvider,
  SidebarRail,
  SidebarTrigger,
  SIDEBAR_WIDTH_ICON,
  resizableSidebarWidth,
  useSidebar,
  useSidebarFolded,
}
