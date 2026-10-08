import * as React from "react"
import { cn } from "cn"

function Label({
  className,
  variant = "default",
  ...props
}: React.ComponentProps<"label"> & {
  /**
   * `line-item`: hidden column-header label in a wide line-items table, shown
   * as a small muted field caption when the row turns compact (@container).
   * `line-item-caption`: the same small muted caption, always visible (for
   * a field inside a line, such as its discount).
   */
  variant?: "default" | "line-item" | "line-item-caption"
}) {
  return (
    <label
      data-slot="label"
      data-variant={variant}
      className={cn(
        "flex items-center gap-2 text-sm leading-none font-medium select-none group-data-[disabled=true]:pointer-events-none group-data-[disabled=true]:opacity-50 peer-disabled:cursor-not-allowed peer-disabled:opacity-50",
        variant === "line-item" &&
          "sr-only @max-2xl:not-sr-only @max-2xl:mb-1 @max-2xl:text-xs @max-2xl:text-muted-foreground",
        variant === "line-item-caption" && "text-xs text-muted-foreground",
        className
      )}
      {...props}
    />
  )
}

export { Label }
