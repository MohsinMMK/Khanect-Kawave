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
   * `line-item-caption`: a small muted caption for a field inside a line,
   * such as its discount.
   */
  variant?: "default" | "line-item-caption"
}): React.ReactElement {
  const defaultProps = {
    className: cn(
      "inline-flex items-center gap-2 text-sm/4 font-medium text-foreground",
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
