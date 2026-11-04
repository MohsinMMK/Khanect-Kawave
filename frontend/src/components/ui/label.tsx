"use client"

import { mergeProps } from "@base-ui/react/merge-props"
import { useRender } from "@base-ui/react/use-render"
import type React from "react"
import { cn } from "@/lib/utils"

export function Label({
  className,
  render,
  variant = "default",
  ...props
}: useRender.ComponentProps<"label"> & {
  /**
   * `line-item`: hidden column-header label in a wide line-items table, shown
   * as a small muted field caption when the row turns compact (@container).
   * `line-item-caption`: the same small muted caption, always visible (for
   * a field inside a line, such as its discount).
   */
  variant?: "default" | "line-item" | "line-item-caption"
}): React.ReactElement {
  const defaultProps = {
    className: cn(
      "inline-flex items-center gap-2 text-base/4.5 font-medium text-foreground sm:text-sm/4",
      variant === "line-item" &&
        "sr-only text-xs text-muted-foreground sm:text-xs @max-2xl:not-sr-only @max-2xl:mb-1",
      variant === "line-item-caption" &&
        "text-xs text-muted-foreground sm:text-xs",
      className
    ),
    "data-slot": "label",
    "data-variant": variant,
  }

  return useRender({
    defaultTagName: "label",
    props: mergeProps<"label">(defaultProps, props),
    render,
  })
}
