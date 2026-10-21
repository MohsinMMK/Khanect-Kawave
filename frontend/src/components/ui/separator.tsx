import { Separator as SeparatorPrimitive } from "@base-ui/react/separator"
import { cn } from "cn"

function Separator({
  className,
  orientation = "horizontal",
  variant = "default",
  ...props
}: SeparatorPrimitive.Props & {
  /** `menu`: the rule between groups of rows in a compact popover menu. */
  variant?: "default" | "menu"
}) {
  return (
    <SeparatorPrimitive
      data-slot="separator"
      data-variant={variant}
      orientation={orientation}
      className={cn(
        "shrink-0 bg-border data-horizontal:h-px data-horizontal:w-full data-vertical:w-px data-vertical:self-stretch",
        variant === "menu" && "mx-2 my-1 data-horizontal:w-auto",
        className
      )}
      {...props}
    />
  )
}

export { Separator }
