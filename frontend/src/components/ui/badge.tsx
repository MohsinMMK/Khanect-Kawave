"use client"

import { mergeProps } from "@base-ui/react/merge-props"
import { useRender } from "@base-ui/react/use-render"
import { cva, type VariantProps } from "class-variance-authority"
import type React from "react"
import { cn } from "@/lib/utils"

export const badgeVariants = cva(
  "relative inline-flex shrink-0 items-center justify-center gap-1 rounded-sm border border-transparent font-medium whitespace-nowrap transition-shadow outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-background disabled:pointer-events-none disabled:opacity-64 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='opacity-'])]:opacity-80 [&_svg:not([class*='size-'])]:size-3 [button&,a&]:cursor-pointer [button&,a&]:pointer-coarse:after:absolute [button&,a&]:pointer-coarse:after:size-full [button&,a&]:pointer-coarse:after:min-h-11 [button&,a&]:pointer-coarse:after:min-w-11",
  {
    defaultVariants: {
      size: "default",
      variant: "default",
    },
    variants: {
      size: {
        default: "h-4.5 min-w-4.5 px-[calc(--spacing(1)-1px)] text-xs",
        lg: "h-5.5 min-w-5.5 px-[calc(--spacing(1.5)-1px)] text-sm",
        sm: "h-4 min-w-4 rounded-[.25rem] px-[calc(--spacing(1)-1px)] text-[.625rem]",
        // A colour's sample with no words, beside the colour's name in a
        // property's option menu.
        swatch: "size-4 min-w-0 rounded-[.25rem] p-0",
      },
      variant: {
        default:
          "bg-primary text-primary-foreground [button&,a&]:hover:bg-primary/90",
        // The app's name for a failed or overdue status: the soft tint, the
        // same as `error`. Coss's solid fill is too loud for a status chip.
        destructive:
          "bg-destructive/8 text-destructive-foreground dark:bg-destructive/16",
        error:
          "bg-destructive/8 text-destructive-foreground dark:bg-destructive/16",
        info: "bg-info/8 text-info-foreground dark:bg-info/16",
        outline:
          "border-input bg-background text-foreground dark:bg-input/32 [button&,a&]:hover:bg-accent/50 dark:[button&,a&]:hover:bg-input/48",
        secondary:
          "bg-secondary text-secondary-foreground [button&,a&]:hover:bg-secondary/90",
        success: "bg-success/8 text-success-foreground dark:bg-success/16",
        warning: "bg-warning/8 text-warning-foreground dark:bg-warning/16",
        // On a photo (a Sell card's cover): a near-solid chip that reads
        // over any picture, in the status's text colour.
        photo: "bg-background/92 text-foreground shadow-xs/5 backdrop-blur-sm",
        "photo-warning":
          "bg-background/92 text-warning-foreground shadow-xs/5 backdrop-blur-sm",
        "photo-destructive":
          "bg-background/92 text-destructive-foreground shadow-xs/5 backdrop-blur-sm",
        // Count bubble on a control (applied filters); pops in when the
        // number changes.
        count:
          "animate-in bg-primary text-primary-foreground duration-(--duration-moderate) ease-(--ease-enter) zoom-in-50",
        // Marks a page that is new to the app (Agents in Home's panel): the
        // soft info tint, so it never competes with the page's one cyan
        // action.
        new: "bg-info/8 text-info-foreground dark:bg-info/16",
        // A small red dot that flags something waiting (a due follow-up on
        // a tab); pair it with screen-reader text. The sm: classes beat the
        // size's own sm: height and width.
        dot: "size-2 min-w-0 rounded-full border-0 bg-destructive p-0 sm:size-2 sm:min-w-0",
      },
    },
  }
)

export interface BadgeProps extends useRender.ComponentProps<"span"> {
  variant?: VariantProps<typeof badgeVariants>["variant"]
  size?: VariantProps<typeof badgeVariants>["size"]
}

export function Badge({
  className,
  variant,
  size,
  render,
  ...props
}: BadgeProps): React.ReactElement {
  const defaultProps = {
    className: cn(badgeVariants({ className, size, variant })),
    "data-slot": "badge",
    "data-variant": variant ?? "default",
  }

  return useRender({
    defaultTagName: "span",
    props: mergeProps<"span">(defaultProps, props),
    render,
  })
}
