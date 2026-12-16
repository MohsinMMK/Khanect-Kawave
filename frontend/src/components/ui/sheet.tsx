"use client"

import * as React from "react"
import { Dialog as SheetPrimitive } from "@base-ui/react/dialog"
import { cn } from "cn"

import {
  SheetStackContext,
  setSheetStackElement,
  setSheetStackOverlay,
  useSheetStack,
} from "@/components/sheet-stack"
import { Button } from "@/components/ui/button"
import { useT } from "@/lib/i18n/i18n"
import { HugeiconsIcon } from "@hugeicons/react"
import { Cancel01Icon } from "@hugeicons/core-free-icons"

/**
 * While an agent is docked beside the page, every side sheet, its backdrop
 * and its widths end at the page card's edge (`--app-aside-space`, `--sheet-room`
 * and `--sheet-inset-*` in `index.css`); otherwise those variables are unset and nothing changes.
 *
 * Joins the shared sheet stack while open (`components/sheet-stack.ts`):
 * lower sheets stay in view beside the top one, pressing one closes the
 * sheets above it and Escape closes the top sheet only.
 */
function Sheet({
  actionsRef,
  open,
  defaultOpen = false,
  onOpenChange,
  ...props
}: SheetPrimitive.Root.Props) {
  const stack = useSheetStack({ actionsRef, open, defaultOpen, onOpenChange })
  return (
    <SheetStackContext.Provider value={stack.entry}>
      <SheetPrimitive.Root
        data-slot="sheet"
        actionsRef={stack.actionsRef}
        open={open}
        defaultOpen={defaultOpen}
        onOpenChange={stack.onOpenChange}
        {...props}
      />
    </SheetStackContext.Provider>
  )
}

function SheetTrigger({ ...props }: SheetPrimitive.Trigger.Props) {
  return <SheetPrimitive.Trigger data-slot="sheet-trigger" {...props} />
}

function SheetClose({ ...props }: SheetPrimitive.Close.Props) {
  return <SheetPrimitive.Close data-slot="sheet-close" {...props} />
}

function SheetPortal({ ...props }: SheetPrimitive.Portal.Props) {
  return <SheetPrimitive.Portal data-slot="sheet-portal" {...props} />
}

function SheetOverlay({ className, ...props }: SheetPrimitive.Backdrop.Props) {
  const entry = React.useContext(SheetStackContext)
  const overlayRef = React.useCallback(
    (overlay: HTMLDivElement | null) => {
      if (entry) setSheetStackOverlay(entry, overlay)
    },
    [entry]
  )
  return (
    <SheetPrimitive.Backdrop
      ref={overlayRef}
      data-slot="sheet-overlay"
      className={cn(
        // Over another sheet only the bottom backdrop dims, so the lower
        // sheets stay sharp. Coss backdrop: 32% black with a soft blur.
        "fixed inset-y-0 start-0 end-(--app-aside-space,0px) z-50 bg-black/32 backdrop-blur-sm transition-opacity duration-(--duration-quick) ease-(--ease-standard) data-ending-style:opacity-0 data-starting-style:opacity-0 data-[stack=upper]:bg-transparent data-[stack=upper]:backdrop-blur-none",
        className
      )}
      {...props}
    />
  )
}

function SheetContent({
  className,
  children,
  side = "right",
  showCloseButton = true,
  closePlacement = "default",
  overlayClassName,
  variant = "default",
  printHidden = false,
  motion = "default",
  size = "default",
  keepMounted = false,
  ...props
}: SheetPrimitive.Popup.Props & {
  side?: "top" | "right" | "bottom" | "left"
  showCloseButton?: boolean
  /** `band` centres the close button on a record header band. */
  closePlacement?: "default" | "band"
  overlayClassName?: string
  variant?: "default" | "content-height" | "adaptive-width" | "catalog-profile"
  printHidden?: boolean
  motion?: "default" | "layered"
  /** Side-sheet width preset from DESIGN.md; `default` keeps the stock 24rem. */
  size?: "default" | "md" | "lg" | "xl" | "half" | "profile" | "full"
  /** Keep the closed sheet in the DOM so an unsaved draft survives reopening. */
  keepMounted?: boolean
}) {
  const t = useT()
  const entry = React.useContext(SheetStackContext)
  const popupRef = React.useCallback(
    (element: HTMLDivElement | null) => {
      if (entry) setSheetStackElement(entry, element, side)
    },
    [entry, side]
  )
  return (
    <SheetPortal
      keepMounted={keepMounted}
      className={cn(printHidden && "no-print")}
    >
      <SheetOverlay className={overlayClassName} />
      <SheetPrimitive.Popup
        ref={popupRef}
        data-slot="sheet-content"
        data-side={side}
        data-variant={variant}
        data-motion={motion}
        data-size={size}
        className={cn(
          "fixed z-50 flex max-w-(--sheet-room,calc(100vw-1rem)) flex-col rounded-2xl border bg-popover text-sm text-popover-foreground shadow-lg/5 transition duration-(--duration-moderate) ease-(--ease-enter) not-dark:bg-clip-padding before:pointer-events-none before:absolute before:inset-0 before:rounded-[calc(var(--radius-2xl)-1px)] before:shadow-[0_1px_--theme(--color-black/4%)] data-ending-style:opacity-0 data-ending-style:ease-(--ease-exit) data-starting-style:opacity-0 data-[side=bottom]:start-0 data-[side=bottom]:end-(--app-aside-space,0px) data-[side=bottom]:bottom-0 data-[side=bottom]:h-auto data-[side=bottom]:max-w-none data-[side=bottom]:rounded-none data-[side=bottom]:border-x-0 data-[side=bottom]:border-b-0 data-[side=bottom]:before:rounded-none data-[side=bottom]:data-ending-style:translate-y-8 data-[side=bottom]:data-starting-style:translate-y-8 data-[side=left]:top-2 data-[side=left]:bottom-2 data-[side=left]:left-[calc(0.5rem+var(--sheet-inset-left,0px))] data-[side=left]:h-[calc(100dvh-1rem)] data-[side=left]:w-3/4 data-[side=left]:overflow-hidden data-[side=left]:data-ending-style:-translate-x-(--sheet-travel,2rem) data-[side=left]:data-starting-style:-translate-x-(--sheet-travel,2rem) data-[side=right]:top-2 data-[side=right]:right-[calc(0.5rem+var(--sheet-inset-right,0px))] data-[side=right]:bottom-2 data-[side=right]:h-[calc(100dvh-1rem)] data-[side=right]:w-3/4 data-[side=right]:overflow-hidden data-[side=right]:data-ending-style:translate-x-(--sheet-travel,2rem) data-[side=right]:data-starting-style:translate-x-(--sheet-travel,2rem) data-[side=top]:start-0 data-[side=top]:end-(--app-aside-space,0px) data-[side=top]:top-0 data-[side=top]:h-auto data-[side=top]:max-w-none data-[side=top]:rounded-none data-[side=top]:border-x-0 data-[side=top]:border-t-0 data-[side=top]:before:rounded-none data-[side=top]:data-ending-style:-translate-y-8 data-[side=top]:data-starting-style:-translate-y-8 max-sm:before:hidden data-[side=left]:sm:max-w-sm data-[side=right]:sm:max-w-sm rtl:data-[side=left]:data-ending-style:translate-x-(--sheet-travel,2rem) rtl:data-[side=left]:data-starting-style:translate-x-(--sheet-travel,2rem) rtl:data-[side=right]:data-ending-style:-translate-x-(--sheet-travel,2rem) rtl:data-[side=right]:data-starting-style:-translate-x-(--sheet-travel,2rem) dark:before:shadow-[0_-1px_--theme(--color-white/6%)]",
          size !== "default" &&
            "data-[side=left]:w-full data-[side=right]:w-full",
          size === "md" &&
            "data-[side=left]:sm:max-w-(--sheet-width-md) data-[side=right]:sm:max-w-(--sheet-width-md)",
          size === "lg" &&
            "data-[side=left]:sm:max-w-(--sheet-width-lg) data-[side=right]:sm:max-w-(--sheet-width-lg)",
          size === "xl" &&
            "data-[side=left]:sm:max-w-(--sheet-width-xl) data-[side=right]:sm:max-w-(--sheet-width-xl) data-[side=left]:lg:max-w-(--sheet-width-xl-wide) data-[side=right]:lg:max-w-(--sheet-width-xl-wide)",
          size === "half" &&
            "data-[side=left]:w-[max(var(--sheet-width-half),var(--sheet-width-lg))] data-[side=right]:w-[max(var(--sheet-width-half),var(--sheet-width-lg))] data-[side=left]:sm:max-w-(--sheet-room,calc(100vw-1rem)) data-[side=right]:sm:max-w-(--sheet-room,calc(100vw-1rem))",
          size === "full" &&
            "data-[side=left]:sm:max-w-(--sheet-room,calc(100vw-1rem)) data-[side=right]:sm:max-w-(--sheet-room,calc(100vw-1rem))",
          size === "profile" &&
            "data-[side=left]:sm:max-w-(--sheet-width-profile) data-[side=right]:sm:max-w-(--sheet-width-profile) data-[side=left]:lg:max-w-(--sheet-width-profile-wide) data-[side=right]:lg:max-w-(--sheet-width-profile-wide)",
          // A lower sheet in the stack is one press target that closes the
          // sheets above it, slightly blurred so it reads as the way back.
          "data-[stack=below]:cursor-pointer data-[stack=below]:blur-(--stack-blur) data-[stack=below]:*:pointer-events-none",
          variant === "catalog-profile" &&
            "data-nested-dialog-open:scale-[0.98] data-nested-dialog-open:duration-(--duration-moderate) data-nested-dialog-open:ease-(--ease-standard) data-[side=left]:data-nested-dialog-open:translate-x-2 data-[side=right]:data-nested-dialog-open:-translate-x-2 motion-reduce:transition-none",
          variant === "adaptive-width" &&
            "motion-safe:transition-[width,max-width,translate,opacity,filter] motion-reduce:transition-none",
          variant === "content-height" &&
            "max-h-(--drawer-height-tall) data-[side=left]:top-1/2 data-[side=left]:bottom-auto data-[side=left]:h-auto data-[side=left]:-translate-y-1/2 data-[side=right]:top-1/2 data-[side=right]:bottom-auto data-[side=right]:h-auto data-[side=right]:-translate-y-1/2 data-[side=left]:lg:top-1/2 data-[side=left]:lg:bottom-auto data-[side=left]:lg:h-auto data-[side=right]:lg:top-1/2 data-[side=right]:lg:bottom-auto data-[side=right]:lg:h-auto",
          motion === "layered" &&
            "duration-(--duration-slow) ease-(--ease-enter) data-ending-style:duration-(--duration-moderate) data-ending-style:ease-(--ease-exit) data-[side=left]:data-starting-style:-translate-x-(--sheet-layered-travel,calc(100%+0.75rem)) data-[side=right]:data-starting-style:translate-x-(--sheet-layered-travel,calc(100%+0.75rem)) motion-reduce:transition-none rtl:data-[side=left]:data-starting-style:-translate-x-(--sheet-layered-travel,calc(100%+0.75rem)) rtl:data-[side=right]:data-starting-style:translate-x-(--sheet-layered-travel,calc(100%+0.75rem))",
          className
        )}
        {...props}
      >
        {children}
        {showCloseButton && (
          <SheetPrimitive.Close
            data-slot="sheet-close"
            render={
              <Button
                variant="ghost"
                className={cn(
                  "absolute end-4",
                  closePlacement === "band" ? "top-3 md:top-1.5" : "top-4"
                )}
                size="icon"
              />
            }
          >
            <HugeiconsIcon icon={Cancel01Icon} strokeWidth={2} />
            <span className="sr-only">{t("record.close")}</span>
          </SheetPrimitive.Close>
        )}
      </SheetPrimitive.Popup>
    </SheetPortal>
  )
}

function SheetHeader({
  className,
  variant = "default",
  ...props
}: React.ComponentProps<"div"> & { variant?: "default" | "task" }) {
  return (
    <div
      data-slot="sheet-header"
      data-variant={variant}
      className={cn(
        "flex flex-col gap-2 p-6",
        variant === "task" && "shrink-0 px-4 pt-6 pb-3 sm:px-6",
        className
      )}
      {...props}
    />
  )
}

function SheetFooter({
  className,
  variant = "default",
  ...props
}: React.ComponentProps<"div"> & { variant?: "default" | "task" }) {
  return (
    <div
      data-slot="sheet-footer"
      data-variant={variant}
      className={cn(
        "mt-auto flex flex-col gap-2 p-6",
        variant === "task" &&
          "shrink-0 border-t bg-background px-4 py-4 safe-area-footer sm:px-6",
        className
      )}
      {...props}
    />
  )
}

function SheetTitle({
  className,
  variant = "default",
  ...props
}: SheetPrimitive.Title.Props & { variant?: "default" | "task" }) {
  return (
    <SheetPrimitive.Title
      data-slot="sheet-title"
      data-variant={variant}
      className={cn(
        "font-heading text-xl font-medium text-foreground",
        className
      )}
      {...props}
    />
  )
}

function SheetDescription({
  className,
  ...props
}: SheetPrimitive.Description.Props) {
  return (
    <SheetPrimitive.Description
      data-slot="sheet-description"
      className={cn("text-sm text-muted-foreground", className)}
      {...props}
    />
  )
}

export {
  Sheet,
  SheetTrigger,
  SheetClose,
  SheetContent,
  SheetHeader,
  SheetFooter,
  SheetTitle,
  SheetDescription,
}
