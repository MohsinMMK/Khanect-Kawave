"use client"

import { Toggle as TogglePrimitive } from "@base-ui/react/toggle"
import { cva, type VariantProps } from "class-variance-authority"
import type React from "react"
import { cn } from "@/lib/utils"

export const toggleVariants = cva(
  "relative inline-flex shrink-0 cursor-pointer items-center justify-center gap-2 rounded-lg border text-base font-medium whitespace-nowrap text-foreground transition-shadow outline-none select-none before:pointer-events-none before:absolute before:inset-0 before:rounded-[calc(var(--radius-lg)-1px)] hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-background disabled:pointer-events-none disabled:opacity-64 data-pressed:bg-input/64 data-pressed:text-accent-foreground sm:text-sm pointer-coarse:after:absolute pointer-coarse:after:size-full pointer-coarse:after:min-h-11 pointer-coarse:after:min-w-11 [&_svg]:pointer-events-none [&_svg]:-mx-0.5 [&_svg]:shrink-0 [&_svg:not([class*='opacity-'])]:opacity-80 [&_svg:not([class*='size-'])]:size-4.5 sm:[&_svg:not([class*='size-'])]:size-4",
  {
    defaultVariants: {
      size: "default",
      variant: "default",
    },
    variants: {
      size: {
        default:
          "px-[calc(--spacing(2)-1px)] max-md:h-11 max-md:min-w-11 md:h-8 md:min-w-8",
        lg: "px-[calc(--spacing(2.5)-1px)] max-md:h-11 max-md:min-w-11 md:h-9 md:min-w-9",
        sm: "px-[calc(--spacing(1.5)-1px)] max-md:h-11 max-md:min-w-11 md:h-7 md:min-w-7",
        // An icon choice inside a menu (the account menu's theme).
        "menu-choice": "px-0 max-md:h-11 max-md:min-w-11 md:h-8 md:min-w-8",
        // One of a few short choices shown at once (a filter's Any, Paid, Unpaid).
        "choice-chip":
          "px-[calc(--spacing(3.5)-1px)] max-md:h-11 max-md:px-[calc(--spacing(4)-1px)] md:h-8",
      },
      variant: {
        default: "border-transparent",
        outline:
          "border-input bg-background shadow-xs/5 not-dark:bg-clip-padding not-disabled:not-active:not-data-pressed:before:shadow-[0_1px_--theme(--color-black/4%)] dark:bg-input/32 dark:not-disabled:not-data-pressed:before:shadow-[0_-1px_--theme(--color-white/2%)] dark:not-disabled:not-active:not-data-pressed:before:shadow-[0_-1px_--theme(--color-white/6%)] dark:hover:bg-input/64 dark:data-pressed:bg-input [:disabled,:active,[data-pressed]]:shadow-none",
        // Quiet until chosen, then a soft fill with a hairline.
        "menu-choice":
          "border-transparent text-muted-foreground hover:text-foreground data-pressed:border-input data-pressed:bg-accent data-pressed:text-foreground",
        // A soft chip until chosen, then filled with the text colour. The pill
        // shape is the point: it reads as a chip, not a button.
        "choice-chip":
          "rounded-full border-transparent bg-secondary font-normal text-muted-foreground before:rounded-full hover:bg-secondary hover:text-foreground data-pressed:bg-foreground data-pressed:text-background data-pressed:hover:bg-foreground data-pressed:hover:text-background",
      },
    },
  }
)

export function Toggle({
  className,
  variant,
  size,
  ...props
}: TogglePrimitive.Props &
  VariantProps<typeof toggleVariants>): React.ReactElement {
  return (
    <TogglePrimitive
      className={cn(toggleVariants({ className, size, variant }))}
      data-slot="toggle"
      {...props}
    />
  )
}

export { TogglePrimitive }
