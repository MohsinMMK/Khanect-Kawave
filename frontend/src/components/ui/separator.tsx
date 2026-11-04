import { Separator as SeparatorPrimitive } from "@base-ui/react/separator"
import type React from "react"
import { cn } from "@/lib/utils"

export function Separator({
  className,
  orientation = "horizontal",
  variant = "default",
  ...props
}: SeparatorPrimitive.Props & {
  /** `menu`: the rule between groups of rows in a compact popover menu. */
  variant?: "default" | "menu"
}): React.ReactElement {
  return (
    <SeparatorPrimitive
      className={cn(
        "shrink-0 bg-border data-[orientation=horizontal]:h-px data-[orientation=horizontal]:w-full data-[orientation=vertical]:w-px data-[orientation=vertical]:not-[[class^='h-']]:not-[[class*='_h-']]:self-stretch",
        variant === "menu" && "mx-2 my-1 data-[orientation=horizontal]:w-auto",
        className
      )}
      data-slot="separator"
      data-variant={variant}
      orientation={orientation}
      {...props}
    />
  )
}

export { SeparatorPrimitive }
