import * as React from "react"
import { Drawer as DrawerPrimitive } from "@base-ui/react/drawer"
import { cn } from "cn"

import {
  SheetStackContext,
  setSheetStackElement,
  setSheetStackOverlay,
  useSheetStack,
} from "@/components/sheet-stack"

type DrawerContextProps = {
  hasSnapPoints: boolean
  modal: DrawerPrimitive.Root.Props["modal"]
  showSwipeHandle: boolean
  swipeDirection: NonNullable<DrawerPrimitive.Root.Props["swipeDirection"]>
}

const DrawerContext = React.createContext<DrawerContextProps | null>(null)

function useDrawer() {
  const context = React.useContext(DrawerContext)

  if (!context) {
    throw new Error("useDrawer must be used within a Drawer.")
  }

  return context
}

/**
 * Joins the shared sheet stack while open (`components/sheet-stack.ts`), as
 * `Sheet` does: a nested drawer leaves the drawer below it a strip in view,
 * pressing the strip closes the drawers above it and Escape closes the top
 * drawer only.
 */
function Drawer({
  modal = true,
  showSwipeHandle = false,
  snapPoints,
  swipeDirection = "down",
  actionsRef,
  open,
  defaultOpen = false,
  onOpenChange,
  ...props
}: DrawerPrimitive.Root.Props & {
  showSwipeHandle?: boolean
}) {
  const hasSnapPoints = snapPoints != null && snapPoints.length > 0
  const contextValue = React.useMemo(
    () => ({ hasSnapPoints, modal, showSwipeHandle, swipeDirection }),
    [hasSnapPoints, modal, showSwipeHandle, swipeDirection]
  )
  const stack = useSheetStack({ actionsRef, open, defaultOpen, onOpenChange })

  return (
    <DrawerContext.Provider value={contextValue}>
      <SheetStackContext.Provider value={stack.entry}>
        <DrawerPrimitive.Root
          data-slot="drawer"
          modal={modal}
          snapPoints={snapPoints}
          swipeDirection={swipeDirection}
          actionsRef={stack.actionsRef}
          open={open}
          defaultOpen={defaultOpen}
          onOpenChange={stack.onOpenChange}
          {...props}
        />
      </SheetStackContext.Provider>
    </DrawerContext.Provider>
  )
}

function DrawerTrigger({ ...props }: DrawerPrimitive.Trigger.Props) {
  return <DrawerPrimitive.Trigger data-slot="drawer-trigger" {...props} />
}

function DrawerPortal({ ...props }: DrawerPrimitive.Portal.Props) {
  return <DrawerPrimitive.Portal data-slot="drawer-portal" {...props} />
}

function DrawerClose({ ...props }: DrawerPrimitive.Close.Props) {
  return <DrawerPrimitive.Close data-slot="drawer-close" {...props} />
}

function DrawerOverlay({
  className,
  ...props
}: DrawerPrimitive.Backdrop.Props) {
  const entry = React.useContext(SheetStackContext)
  const overlayRef = React.useCallback(
    (overlay: HTMLDivElement | null) => {
      if (entry) setSheetStackOverlay(entry, overlay)
    },
    [entry]
  )
  return (
    <DrawerPrimitive.Backdrop
      ref={overlayRef}
      data-slot="drawer-overlay"
      className={cn(
        // Over another drawer only the bottom backdrop dims, as with sheets.
        // Coss backdrop: 32% black with a soft blur.
        "fixed inset-0 z-50 min-h-dvh bg-black/32 opacity-[max(var(--drawer-overlay-min-opacity,0),calc(1-var(--drawer-swipe-progress)))] backdrop-blur-sm transition-opacity duration-(--duration-slow) ease-(--ease-glide) select-none data-ending-style:pointer-events-none data-ending-style:opacity-0 data-ending-style:duration-[calc(var(--drawer-swipe-strength)*var(--duration-slow))] data-snap-points:[--drawer-overlay-min-opacity:0.5] data-starting-style:opacity-0 data-swiping:duration-0 data-[stack=upper]:bg-transparent data-[stack=upper]:backdrop-blur-none supports-[-webkit-touch-callout:none]:absolute",
        className
      )}
      {...props}
    />
  )
}

function DrawerSwipeHandle({
  className,
  ...props
}: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="drawer-swipe-handle"
      aria-hidden="true"
      className={cn(
        "relative z-10 flex shrink-0 cursor-grab transition-opacity duration-(--duration-quick) group-data-nested-drawer-open/drawer-popup:opacity-0 group-data-nested-drawer-swiping/drawer-popup:opacity-100 group-data-[swipe-axis=x]/drawer-popup:h-full group-data-[swipe-axis=x]/drawer-popup:w-3 group-data-[swipe-axis=x]/drawer-popup:items-center group-data-[swipe-axis=y]/drawer-popup:h-3 group-data-[swipe-axis=y]/drawer-popup:w-full group-data-[swipe-axis=y]/drawer-popup:justify-center group-data-[swipe-direction=down]/drawer-popup:items-end group-data-[swipe-direction=left]/drawer-popup:order-last group-data-[swipe-direction=left]/drawer-popup:justify-start group-data-[swipe-direction=right]/drawer-popup:justify-end group-data-[swipe-direction=up]/drawer-popup:order-last group-data-[swipe-direction=up]/drawer-popup:items-start after:block after:shrink-0 after:rounded-full after:bg-input group-data-[swipe-axis=x]/drawer-popup:after:h-[100px] group-data-[swipe-axis=x]/drawer-popup:after:w-1.5 group-data-[swipe-axis=y]/drawer-popup:after:h-1.5 group-data-[swipe-axis=y]/drawer-popup:after:w-[100px] active:cursor-grabbing",
        className
      )}
      {...props}
    />
  )
}

/** The screen edge each swipe direction's drawer sits on. */
const drawerSides = {
  down: "bottom",
  up: "top",
  left: "left",
  right: "right",
} as const

function DrawerContent({
  className,
  children,
  printHidden = false,
  size = "default",
  fill = false,
  keepMounted = false,
  ...props
}: DrawerPrimitive.Popup.Props & {
  printHidden?: boolean
  /** Keep the closed drawer in the DOM so an unsaved draft survives reopening. */
  keepMounted?: boolean
  /** Bottom-drawer height cap from DESIGN.md; `default` keeps 100dvh minus 6rem. */
  size?: "default" | "short" | "medium" | "tall" | "full"
  /** With a size preset, fill the cap instead of following the measured content height. */
  fill?: boolean
}) {
  const { hasSnapPoints, modal, showSwipeHandle, swipeDirection } = useDrawer()
  const swipeAxis =
    swipeDirection === "down" || swipeDirection === "up" ? "y" : "x"
  const entry = React.useContext(SheetStackContext)
  const popupRef = React.useCallback(
    (element: HTMLDivElement | null) => {
      if (entry)
        setSheetStackElement(entry, element, drawerSides[swipeDirection])
    },
    [entry, swipeDirection]
  )

  return (
    <DrawerPortal
      data-slot="drawer-portal"
      keepMounted={keepMounted}
      className={cn(printHidden && "no-print")}
    >
      {modal === true && (
        <DrawerOverlay data-snap-points={hasSnapPoints ? "" : undefined} />
      )}
      <DrawerPrimitive.Viewport
        data-slot="drawer-viewport"
        data-modal={modal}
        className="pointer-events-none fixed inset-0 z-50 select-none data-[modal=true]:pointer-events-auto"
      >
        <DrawerPrimitive.Popup
          ref={popupRef}
          data-slot="drawer-popup"
          data-swipe-axis={swipeAxis}
          data-snap-points={hasSnapPoints ? "" : undefined}
          data-size={size}
          className={cn(
            // Base.
            "group/drawer-popup pointer-events-auto fixed z-50 m-(--drawer-inset,0px) flex h-(--drawer-content-height) max-h-(--drawer-content-max-height,none) min-h-0 w-(--drawer-content-width,auto) transform-[translate3d(var(--translate-x,0px),var(--translate-y,0px),0)_scale(var(--stack-scale))] flex-col rounded-2xl border bg-popover text-sm text-popover-foreground shadow-lg/5 transition-[transform,height,opacity,filter] duration-(--duration-slow) ease-(--ease-glide) will-change-transform outline-none select-none [--drawer-bleed-background:transparent] [--drawer-inset:--spacing(2)] [--drawer-stacked-shadow:0_-20px_25px_-5px_rgb(0_0_0/0.1),0_-8px_10px_-6px_rgb(0_0_0/0.1)] [interpolate-size:allow-keywords] not-dark:bg-clip-padding before:pointer-events-none before:absolute before:inset-0 before:rounded-[calc(var(--radius-2xl)-1px)] before:shadow-[0_1px_--theme(--color-black/4%)] data-[swipe-direction=down]:data-nested-drawer-open:shadow-(--drawer-stacked-shadow) motion-reduce:transition-none dark:before:shadow-[0_-1px_--theme(--color-white/6%)]",
            // Nested. A lower drawer stays `--stack-strip` taller than the
            // drawer on top, shared between the lower drawers, so its header
            // shows above it (owner decision, 27 Oct 2026); the drawer on top
            // stops short enough to leave the strip on screen. The strip is
            // slightly blurred, and pressing it closes the drawers above
            // (`components/sheet-stack.ts`).
            "data-nested-drawer-open:overflow-hidden data-nested-drawer-open:brightness-95 data-[stack=below]:cursor-pointer data-[stack=below]:blur-(--stack-blur) data-[stack=below]:*:pointer-events-none data-[swipe-direction=down]:data-nested:not-data-nested-drawer-open:[--drawer-content-max-height:min(var(--drawer-size-max-height),calc(100dvh-var(--stack-strip)-3rem))]",
            // Bleed.
            "after:pointer-events-none after:absolute after:bg-(--drawer-bleed-background,var(--color-popover)) data-[swipe-axis=x]:after:inset-y-0 data-[swipe-axis=x]:after:w-(--bleed) data-[swipe-axis=y]:after:inset-x-0 data-[swipe-axis=y]:after:h-(--bleed) data-[swipe-direction=down]:after:top-full data-[swipe-direction=left]:after:end-full data-[swipe-direction=right]:after:start-full data-[swipe-direction=up]:after:bottom-full",
            // Sizing.
            "[--drawer-content-height:var(--drawer-height,auto)] data-[swipe-axis=x]:[--drawer-content-width:75%] data-[swipe-axis=y]:[--drawer-content-max-height:var(--drawer-size-max-height)] data-[swipe-axis=y]:data-snap-points:[--drawer-content-height:100dvh] data-[swipe-axis=x]:sm:[--drawer-content-width:24rem]",
            size === "default" &&
              "[--drawer-size-max-height:calc(100dvh-6rem)]",
            size === "short" &&
              "[--drawer-size-max-height:var(--drawer-height-short)]",
            size === "medium" &&
              "[--drawer-size-max-height:var(--drawer-height-medium)]",
            size === "tall" &&
              "[--drawer-size-max-height:var(--drawer-height-tall)]",
            size === "full" &&
              "[--drawer-size-max-height:calc(var(--drawer-height-full)-1rem)]",
            // Without fill the drawer keeps following its measured height.
            size !== "default" &&
              fill &&
              "data-[swipe-axis=y]:[--drawer-content-height:var(--drawer-content-max-height)]",
            // Stack.
            "[--bleed:3rem] [--peek:1rem] [--stack-height:var(--drawer-frontmost-height,var(--drawer-height,0px))] [--stack-peek-offset:max(0px,calc((var(--nested-drawers)-var(--stack-progress))*var(--peek)))] [--stack-progress:clamp(0,var(--drawer-swipe-progress),1)] [--stack-scale-base:max(0,calc(1-(var(--nested-drawers)*var(--stack-step))))] [--stack-scale:clamp(0,calc(var(--stack-scale-base)+(var(--stack-step)*var(--stack-progress))),1)] [--stack-shrink:calc(1-var(--stack-scale))] [--stack-step:0.05] [--stack-strip:22dvh]",
            // Transitions.
            "data-ending-style:transform-(--closed-transform) data-ending-style:opacity-[0.9999] data-ending-style:duration-[calc(var(--drawer-swipe-strength)*var(--duration-slow))] data-nested-drawer-swiping:duration-0 data-ending-style:data-nested-drawer-swiping:duration-[calc(var(--drawer-swipe-strength)*var(--duration-slow))] data-starting-style:transform-(--closed-transform) data-swiping:duration-0 data-ending-style:data-swiping:duration-[calc(var(--drawer-swipe-strength)*var(--duration-slow))]",
            // Axis: y.
            "data-[swipe-axis=y]:inset-x-0 data-[swipe-axis=y]:data-nested-drawer-open:h-[calc(var(--stack-height)+var(--nested-drawers)*var(--stack-strip)/var(--stack-lower,1))]",
            // Axis: x.
            "data-[swipe-axis=x]:inset-y-0 data-[swipe-axis=x]:flex-row",
            // Direction: down.
            "data-[swipe-direction=down]:bottom-0 data-[swipe-direction=down]:origin-bottom data-[swipe-direction=down]:[--closed-transform:translate3d(0,calc(100%+var(--drawer-inset,0px)+2px),0)] data-[swipe-direction=down]:[--translate-y:calc(var(--drawer-snap-point-offset,0px)+var(--drawer-swipe-movement-y)-var(--stack-peek-offset)-(var(--stack-shrink)*var(--stack-height)))]",
            // Direction: up.
            "data-[swipe-direction=up]:top-0 data-[swipe-direction=up]:origin-top data-[swipe-direction=up]:[--closed-transform:translate3d(0,calc(-100%-var(--drawer-inset,0px)-2px),0)] data-[swipe-direction=up]:[--translate-y:calc(var(--drawer-snap-point-offset,0px)+var(--drawer-swipe-movement-y)+var(--stack-peek-offset)+(var(--stack-shrink)*var(--stack-height)))]",
            // Direction: left.
            "data-[swipe-direction=left]:start-0 data-[swipe-direction=left]:origin-left data-[swipe-direction=left]:[--closed-transform:translate3d(calc(-100%-var(--drawer-inset,0px)-2px),0,0)] data-[swipe-direction=left]:[--translate-x:calc(var(--drawer-swipe-movement-x)+var(--stack-peek-offset)+(var(--stack-shrink)*100%))]",
            // Direction: right.
            "data-[swipe-direction=right]:end-0 data-[swipe-direction=right]:origin-right data-[swipe-direction=right]:[--closed-transform:translate3d(calc(100%+var(--drawer-inset,0px)+2px),0,0)] data-[swipe-direction=right]:[--translate-x:calc(var(--drawer-swipe-movement-x)-var(--stack-peek-offset)-(var(--stack-shrink)*100%))]",
            className
          )}
          {...props}
        >
          {showSwipeHandle && <DrawerSwipeHandle />}
          <DrawerPrimitive.Content
            data-slot="drawer-content"
            className={cn(
              "flex min-h-0 flex-1 flex-col overflow-hidden overscroll-contain rounded-[inherit] select-text group-data-swiping/drawer-popup:select-none"
            )}
          >
            {children}
          </DrawerPrimitive.Content>
        </DrawerPrimitive.Popup>
      </DrawerPrimitive.Viewport>
    </DrawerPortal>
  )
}

function DrawerHeader({
  className,
  variant = "default",
  ...props
}: React.ComponentProps<"div"> & {
  variant?: "default" | "read-only-detail" | "toolbar"
}) {
  return (
    <div
      data-slot="drawer-header"
      data-variant={variant}
      className={cn(
        variant === "read-only-detail" || variant === "toolbar"
          ? "flex shrink-0 flex-row items-center justify-between border-b px-4 py-4 text-start"
          : "flex shrink-0 flex-col gap-0.5 p-4 pb-0 group-data-[swipe-axis=y]/drawer-popup:text-center md:gap-1.5 md:text-start",
        className
      )}
      {...props}
    />
  )
}

function DrawerFooter({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="drawer-footer"
      className={cn("mt-auto flex shrink-0 flex-col gap-2 p-4 pt-0", className)}
      {...props}
    />
  )
}

function DrawerTitle({
  className,
  variant = "default",
  ...props
}: DrawerPrimitive.Title.Props & {
  variant?: "default" | "read-only-detail" | "toolbar"
}) {
  return (
    <DrawerPrimitive.Title
      data-slot="drawer-title"
      data-variant={variant}
      className={cn(
        variant === "read-only-detail" || variant === "toolbar"
          ? "font-heading text-lg font-medium text-foreground"
          : "font-heading text-base font-medium text-foreground",
        className
      )}
      {...props}
    />
  )
}

function DrawerDescription({
  className,
  ...props
}: DrawerPrimitive.Description.Props) {
  return (
    <DrawerPrimitive.Description
      data-slot="drawer-description"
      className={cn("text-sm text-balance text-muted-foreground", className)}
      {...props}
    />
  )
}

export {
  Drawer,
  DrawerPortal,
  DrawerOverlay,
  DrawerSwipeHandle,
  DrawerTrigger,
  DrawerClose,
  DrawerContent,
  DrawerHeader,
  DrawerFooter,
  DrawerTitle,
  DrawerDescription,
}
