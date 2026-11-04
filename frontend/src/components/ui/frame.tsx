import type * as React from "react"
import { cn } from "@/lib/utils"

export function Frame({
  className,
  ...props
}: React.ComponentProps<"div">): React.ReactElement {
  return (
    <div
      className={cn(
        "relative flex flex-col rounded-2xl bg-muted/72 p-1",
        "*:[[data-slot=frame-panel]+[data-slot=frame-panel]]:mt-1",
        className
      )}
      data-slot="frame"
      {...props}
    />
  )
}

export function FramePanel({
  className,
  variant = "default",
  ...props
}: React.ComponentProps<"div"> & {
  /** `flush`: no padding, for a panel that holds a table or a list (coss's stacked panel). */
  variant?: "default" | "flush"
}): React.ReactElement {
  return (
    <div
      className={cn(
        "relative rounded-xl border bg-background bg-clip-padding p-5 shadow-xs/5 before:pointer-events-none before:absolute before:inset-0 before:rounded-[calc(var(--radius-xl)-1px)] before:shadow-[0_1px_--theme(--color-black/4%)] dark:before:shadow-[0_-1px_--theme(--color-white/6%)]",
        variant === "flush" && "p-0",
        className
      )}
      data-slot="frame-panel"
      data-variant={variant}
      {...props}
    />
  )
}

export function FrameHeader({
  className,
  ...props
}: React.ComponentProps<"header">): React.ReactElement {
  return (
    <header
      className={cn("flex flex-col px-5 py-4", className)}
      data-slot="frame-panel-header"
      {...props}
    />
  )
}

export function FrameTitle({
  className,
  ...props
}: React.ComponentProps<"div">): React.ReactElement {
  return (
    <div
      className={cn("text-sm font-medium", className)}
      data-slot="frame-panel-title"
      {...props}
    />
  )
}

export function FrameDescription({
  className,
  ...props
}: React.ComponentProps<"div">): React.ReactElement {
  return (
    <div
      className={cn("text-sm text-muted-foreground", className)}
      data-slot="frame-panel-description"
      {...props}
    />
  )
}

export function FrameFooter({
  className,
  variant = "default",
  ...props
}: React.ComponentProps<"footer"> & {
  /** `compact`: the tight footer coss puts under a table (its pager bar). */
  variant?: "default" | "compact"
}): React.ReactElement {
  return (
    <footer
      className={cn("px-5 py-4", variant === "compact" && "p-2", className)}
      data-slot="frame-panel-footer"
      data-variant={variant}
      {...props}
    />
  )
}
