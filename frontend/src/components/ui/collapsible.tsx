"use client"

import { Collapsible as CollapsiblePrimitive } from "@base-ui/react/collapsible"
import { ArrowDown01Icon } from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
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
        // The chevron (CollapsibleIndicator) turns over while the panel is open,
        // as in the Accordion.
        "data-panel-open:*:data-[slot=collapsible-indicator]:rotate-180",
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

/**
 * The Accordion's chevron for a trigger: place it as a direct child of
 * CollapsibleTrigger and it turns over while the panel is open.
 */
export function CollapsibleIndicator({
  className,
  ...props
}: Omit<
  React.ComponentProps<typeof HugeiconsIcon>,
  "icon" | "ref"
>): React.ReactElement {
  return (
    <HugeiconsIcon
      aria-hidden="true"
      className={cn(
        "pointer-events-none size-4 shrink-0 opacity-80 transition-transform duration-(--duration-quick) ease-(--ease-standard) motion-reduce:transition-none",
        className
      )}
      data-slot="collapsible-indicator"
      icon={ArrowDown01Icon}
      strokeWidth={2}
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
        // A landing answer unfolds, then fades in and settles from just above;
        // closing fades it out as the row folds.
        variant === "faq" &&
          "pb-4 text-sm text-muted-foreground *:transition-[opacity,translate] *:duration-(--duration-moderate) *:ease-(--ease-enter) data-ending-style:*:opacity-0 data-starting-style:*:-translate-y-1 data-starting-style:*:opacity-0 motion-reduce:*:transition-none",
        className
      )}
      data-slot="collapsible-content"
      data-variant={variant}
      {...props}
    />
  )
}

export { CollapsiblePrimitive, CollapsiblePanel as CollapsibleContent }
