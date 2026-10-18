"use client"

import { Collapsible as CollapsiblePrimitive } from "@base-ui/react/collapsible"
import { cn } from "cn"

function Collapsible({
  className,
  variant = "default",
  ...props
}: CollapsiblePrimitive.Root.Props & {
  variant?: "default" | "register-row" | "guide-stage" | "faq"
}) {
  return (
    <CollapsiblePrimitive.Root
      data-slot="collapsible"
      data-variant={variant}
      className={cn(
        variant === "register-row" && "border-b last:border-b-0",
        variant === "guide-stage" && "rounded-xl bg-muted/40 p-4",
        // Public landing FAQ: one question per divided row.
        variant === "faq" && "border-b",
        className
      )}
      {...props}
    />
  )
}

function CollapsibleTrigger({
  className,
  variant = "default",
  ...props
}: CollapsiblePrimitive.Trigger.Props & {
  variant?: "default" | "register-row" | "guide-stage" | "faq"
}) {
  return (
    <CollapsiblePrimitive.Trigger
      data-slot="collapsible-trigger"
      data-variant={variant}
      className={cn(
        // A group heading in a register: one 44px row step on a tablet
        // or desktop, like the records under it; 44px on a phone.
        variant === "register-row" &&
          "group flex min-h-11 w-full items-center gap-3 bg-muted/60 px-4 text-start transition-colors hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none focus-visible:ring-inset md:min-h-11",
        variant === "guide-stage" &&
          "flex w-full items-center gap-3 text-start text-sm font-medium",
        variant === "faq" &&
          "group flex min-h-14 w-full items-center justify-between gap-4 py-4 text-start font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring",
        className
      )}
      {...props}
    />
  )
}

function CollapsibleContent({
  className,
  variant = "default",
  ...props
}: CollapsiblePrimitive.Panel.Props & {
  variant?: "default" | "supporting-text" | "guide-stage" | "faq"
}) {
  return (
    <CollapsiblePrimitive.Panel
      data-slot="collapsible-content"
      data-variant={variant}
      className={cn(
        variant === "supporting-text" && "pt-2 text-sm text-muted-foreground",
        variant === "guide-stage" && "pt-4",
        variant === "faq" && "pb-4 text-sm text-muted-foreground",
        className
      )}
      {...props}
    />
  )
}

export { Collapsible, CollapsibleTrigger, CollapsibleContent }
