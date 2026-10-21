"use client"

import * as React from "react"
import { Dialog as SheetPrimitive } from "@base-ui/react/dialog"
import { cn } from "cn"

import { Button } from "@/components/ui/button"
import { HugeiconsIcon } from "@hugeicons/react"
import { Cancel01Icon } from "@hugeicons/core-free-icons"

function Sheet({ ...props }: SheetPrimitive.Root.Props) {
  return <SheetPrimitive.Root data-slot="sheet" {...props} />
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
  return (
    <SheetPrimitive.Backdrop
      data-slot="sheet-overlay"
      className={cn(
        "fixed inset-0 z-50 bg-black/30 transition-opacity duration-(--duration-quick) ease-(--ease-standard) data-ending-style:opacity-0 data-starting-style:opacity-0 supports-backdrop-filter:backdrop-blur-sm",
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
  /** `band` centres the close button on a 56px record header band. */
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
  return (
    <SheetPortal
      keepMounted={keepMounted}
      className={cn(printHidden && "no-print")}
    >
      <SheetOverlay className={overlayClassName} />
      <SheetPrimitive.Popup
        data-slot="sheet-content"
        data-side={side}
        data-variant={variant}
        data-motion={motion}
        data-size={size}
        className={cn(
          "fixed z-50 flex max-w-[calc(100vw-1rem)] flex-col rounded-4xl bg-popover bg-clip-padding text-sm text-popover-foreground shadow-xl transition duration-(--duration-moderate) ease-(--ease-enter) data-ending-style:opacity-0 data-ending-style:ease-(--ease-exit) data-starting-style:opacity-0 data-[side=bottom]:inset-x-0 data-[side=bottom]:bottom-0 data-[side=bottom]:h-auto data-[side=bottom]:max-w-none data-[side=bottom]:rounded-none data-[side=bottom]:border-t data-[side=bottom]:data-ending-style:translate-y-[2.5rem] data-[side=bottom]:data-starting-style:translate-y-[2.5rem] data-[side=left]:top-2 data-[side=left]:bottom-2 data-[side=left]:left-2 data-[side=left]:h-[calc(100dvh-1rem)] data-[side=left]:w-3/4 data-[side=left]:overflow-hidden data-[side=left]:border data-[side=left]:data-ending-style:translate-x-[-2.5rem] data-[side=left]:data-starting-style:translate-x-[-2.5rem] data-[side=right]:top-2 data-[side=right]:right-2 data-[side=right]:bottom-2 data-[side=right]:h-[calc(100dvh-1rem)] data-[side=right]:w-3/4 data-[side=right]:overflow-hidden data-[side=right]:border data-[side=right]:data-ending-style:translate-x-[2.5rem] data-[side=right]:data-starting-style:translate-x-[2.5rem] data-[side=top]:inset-x-0 data-[side=top]:top-0 data-[side=top]:h-auto data-[side=top]:max-w-none data-[side=top]:rounded-none data-[side=top]:border-b data-[side=top]:data-ending-style:translate-y-[-2.5rem] data-[side=top]:data-starting-style:translate-y-[-2.5rem] data-[side=left]:sm:max-w-sm data-[side=right]:sm:max-w-sm rtl:data-[side=left]:data-ending-style:-translate-x-[-2.5rem] rtl:data-[side=left]:data-starting-style:-translate-x-[-2.5rem] rtl:data-[side=right]:data-ending-style:-translate-x-[2.5rem] rtl:data-[side=right]:data-starting-style:-translate-x-[2.5rem]",
          size !== "default" &&
            "data-[side=left]:w-full data-[side=right]:w-full",
          size === "md" &&
            "data-[side=left]:sm:max-w-(--sheet-width-md) data-[side=right]:sm:max-w-(--sheet-width-md)",
          size === "lg" &&
            "data-[side=left]:sm:max-w-(--sheet-width-lg) data-[side=right]:sm:max-w-(--sheet-width-lg)",
          size === "xl" &&
            "data-[side=left]:sm:max-w-(--sheet-width-xl) data-[side=right]:sm:max-w-(--sheet-width-xl) data-[side=left]:lg:max-w-(--sheet-width-xl-wide) data-[side=right]:lg:max-w-(--sheet-width-xl-wide)",
          size === "half" &&
            "data-[side=left]:w-[max(var(--sheet-width-half),var(--sheet-width-lg))] data-[side=right]:w-[max(var(--sheet-width-half),var(--sheet-width-lg))] data-[side=left]:sm:max-w-[calc(100vw-1rem)] data-[side=right]:sm:max-w-[calc(100vw-1rem)]",
          size === "full" &&
            "data-[side=left]:sm:max-w-[calc(100vw-1rem)] data-[side=right]:sm:max-w-[calc(100vw-1rem)]",
          size === "profile" &&
            "data-[side=left]:sm:max-w-(--sheet-width-profile) data-[side=right]:sm:max-w-(--sheet-width-profile) data-[side=left]:lg:max-w-(--sheet-width-profile-wide) data-[side=right]:lg:max-w-(--sheet-width-profile-wide)",
          variant === "catalog-profile" &&
            "data-nested-dialog-open:scale-[0.98] data-nested-dialog-open:duration-(--duration-moderate) data-nested-dialog-open:ease-(--ease-standard) data-[side=left]:data-nested-dialog-open:translate-x-2 data-[side=right]:data-nested-dialog-open:-translate-x-2 motion-reduce:transition-none",
          variant === "adaptive-width" &&
            "motion-safe:transition-[width,max-width,translate,opacity] motion-reduce:transition-none",
          variant === "content-height" &&
            "max-h-(--drawer-height-tall) data-[side=left]:top-1/2 data-[side=left]:bottom-auto data-[side=left]:h-auto data-[side=left]:-translate-y-1/2 data-[side=right]:top-1/2 data-[side=right]:bottom-auto data-[side=right]:h-auto data-[side=right]:-translate-y-1/2 data-[side=left]:lg:top-1/2 data-[side=left]:lg:bottom-auto data-[side=left]:lg:h-auto data-[side=right]:lg:top-1/2 data-[side=right]:lg:bottom-auto data-[side=right]:lg:h-auto",
          motion === "layered" &&
            "duration-(--duration-slow) ease-(--ease-enter) data-ending-style:duration-(--duration-moderate) data-ending-style:ease-(--ease-exit) data-[side=left]:data-starting-style:translate-x-[calc(-100%-0.75rem)] data-[side=right]:data-starting-style:translate-x-[calc(100%+0.75rem)] motion-reduce:transition-none rtl:data-[side=left]:data-starting-style:-translate-x-[calc(-100%-0.75rem)] rtl:data-[side=right]:data-starting-style:-translate-x-[calc(100%+0.75rem)]",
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
                  "absolute end-4 bg-secondary",
                  closePlacement === "band" ? "top-3" : "top-4"
                )}
                size="icon-sm"
              />
            }
          >
            <HugeiconsIcon icon={Cancel01Icon} strokeWidth={2} />
            <span className="sr-only">Close</span>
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
        "flex flex-col gap-1.5 p-6",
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
        "font-heading text-base font-medium text-foreground",
        variant === "task" && "text-lg font-medium",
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
