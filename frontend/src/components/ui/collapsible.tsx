"use client"

import { Collapsible as CollapsiblePrimitive } from "@base-ui/react/collapsible"
import type React from "react"
import { cn } from "@/lib/utils"

/**
 * Named shapes the app uses:
 * - `register-row`: a group heading in a register, divided from the next.
 * - `guide-stage`: a stage of the getting-started guide, on a soft panel.
 * - `faq`: one question on the public landing page, one divided row each.
 */
type CollapsibleVariant = "default" | "register-row" | "guide-stage" | "faq"

export function Collapsible({
  className,
  variant = "default",
  ...props
}: CollapsiblePrimitive.Root.Props & {
  variant?: CollapsibleVariant
}): React.ReactElement {
  return (
    <CollapsiblePrimitive.Root
      className={cn(
        variant === "register-row" && "border-b last:border-b-0",
        variant === "guide-stage" && "rounded-2xl bg-muted/40 p-4",
        variant === "faq" && "border-b",
        className
      )}
      data-slot="collapsible"
      data-variant={variant}
      {...props}
    />
  )
}

export function CollapsibleTrigger({
  className,
  variant = "default",
  ...props
}: CollapsiblePrimitive.Trigger.Props & {
  variant?: CollapsibleVariant
}): React.ReactElement {
  return (
    <CollapsiblePrimitive.Trigger
      className={cn(
        // A group heading in a register: one 44px row step on a tablet
        // or desktop, like the records under it; 44px on a phone.
        variant === "register-row" &&
          "group flex min-h-11 w-full cursor-pointer items-center gap-3 bg-muted/60 px-4 text-start transition-colors outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
        variant === "guide-stage" &&
          "flex w-full cursor-pointer items-center gap-3 rounded-md text-start text-sm font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring",
        variant === "faq" &&
          "group flex min-h-14 w-full cursor-pointer items-center justify-between gap-4 rounded-md py-4 text-start font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring",
        className
      )}
      data-slot="collapsible-trigger"
      data-variant={variant}
      {...props}
    />
  )
}

export function CollapsiblePanel({
  className,
  variant = "default",
  ...props
}: CollapsiblePrimitive.Panel.Props & {
  variant?: "default" | "supporting-text" | "guide-stage" | "faq"
}): React.ReactElement {
  return (
    <CollapsiblePrimitive.Panel
      className={cn(
        "h-(--collapsible-panel-height) overflow-hidden transition-[height] duration-(--duration-moderate) ease-(--ease-standard) data-ending-style:h-0 data-starting-style:h-0 motion-reduce:duration-0",
        variant === "supporting-text" && "pt-2 text-sm text-muted-foreground",
        variant === "guide-stage" && "pt-4",
        variant === "faq" && "pb-4 text-sm text-muted-foreground",
        className
      )}
      data-slot="collapsible-content"
      data-variant={variant}
      {...props}
    />
  )
}

export { CollapsiblePrimitive, CollapsiblePanel as CollapsibleContent }
