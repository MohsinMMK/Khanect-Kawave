"use client"

import { Collapsible as CollapsiblePrimitive } from "@base-ui/react/collapsible"
import { cn } from "cn"

function Collapsible({
  className,
  variant = "default",
  ...props
}: CollapsiblePrimitive.Root.Props & {
  variant?: "default" | "register-row" | "guide-stage"
}) {
  return (
    <CollapsiblePrimitive.Root
      data-slot="collapsible"
      data-variant={variant}
      className={cn(
        variant === "register-row" && "border-b last:border-b-0",
        variant === "guide-stage" && "rounded-xl bg-muted/40 p-4",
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
  variant?: "default" | "register-row" | "guide-stage"
}) {
  return (
    <CollapsiblePrimitive.Trigger
      data-slot="collapsible-trigger"
      data-variant={variant}
      className={cn(
        variant === "register-row" &&
          "group flex min-h-12 w-full items-center gap-3 bg-muted/60 px-4 text-start transition-colors hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none focus-visible:ring-inset",
        variant === "guide-stage" &&
          "flex w-full items-center gap-3 text-start text-sm font-medium",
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
  variant?: "default" | "supporting-text" | "guide-stage"
}) {
  return (
    <CollapsiblePrimitive.Panel
      data-slot="collapsible-content"
      data-variant={variant}
      className={cn(
        variant === "supporting-text" && "pt-2 text-sm text-muted-foreground",
        variant === "guide-stage" && "pt-4",
        className
      )}
      {...props}
    />
  )
}

export { Collapsible, CollapsibleTrigger, CollapsibleContent }
