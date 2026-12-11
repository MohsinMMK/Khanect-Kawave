"use client"

import { mergeProps } from "@base-ui/react/merge-props"
import { useRender } from "@base-ui/react/use-render"
import type React from "react"
import { cn } from "@/lib/utils"

export type TableVariant = "default" | "card"

export type TableProps = React.ComponentProps<"table"> & {
  variant?: TableVariant
  render?: useRender.ComponentProps<"div">["render"]
  /**
   * Grid lines: a line under every row and between every column, the outer
   * line on the table's own container. Tables in sheets use it.
   */
  grid?: boolean
}

export function Table({
  className,
  variant = "default",
  render,
  grid = false,
  ...props
}: TableProps): React.ReactElement {
  const defaultProps = {
    children: (
      <table
        className={cn(
          "w-full caption-bottom text-sm in-data-[variant=card]:border-separate in-data-[variant=card]:border-spacing-0",
          // Separate borders: each cell draws its own rule under it and
          // beside it; the last column and the last row leave the outer line
          // to the container.
          grid &&
            "border-separate border-spacing-0 [&_tbody_tr:last-child>td]:border-b-0 [&_td]:border-b [&_td:not(:last-child)]:border-e [&_tfoot_td]:border-t [&_tfoot_td]:border-b-0 [&_th]:border-b [&_th:not(:last-child)]:border-e",
          className
        )}
        data-slot="table"
        {...props}
      />
    ),
    className: cn(
      "relative w-full overflow-x-auto",
      grid && "rounded-xl border"
    ),
    "data-slot": "table-container",
    "data-variant": variant,
  }

  return useRender({
    defaultTagName: "div",
    props: mergeProps<"div">(defaultProps, {}),
    render,
  })
}

export function TableHeader({
  className,
  variant = "default",
  ...props
}: React.ComponentProps<"thead"> & {
  variant?: "default" | "muted"
}): React.ReactElement {
  return (
    <thead
      className={cn(
        // Column headings are labels, not records: no hover fill.
        "[&_tr]:border-b [&_tr]:hover:bg-transparent [&_tr]:hover:*:bg-transparent",
        variant === "muted" && "bg-muted/30",
        className
      )}
      data-slot="table-header"
      data-variant={variant}
      {...props}
    />
  )
}

export function TableBody({
  className,
  ...props
}: React.ComponentProps<"tbody">): React.ReactElement {
  return (
    <tbody
      className={cn(
        "relative before:pointer-events-none before:absolute before:inset-px before:rounded-[calc(var(--radius-xl)-1px)] before:shadow-[0_1px_--theme(--color-black/4%)] not-in-data-[variant=card]:before:hidden in-data-[variant=card]:rounded-xl in-data-[variant=card]:shadow-xs/5 dark:before:shadow-[0_-1px_--theme(--color-white/8%)] [&_tr:last-child]:border-0 in-data-[variant=card]:*:[tr]:border-0 in-data-[variant=card]:*:[tr]:*:[td]:border-b in-data-[variant=card]:*:[tr]:*:[td]:bg-card in-data-[variant=card]:*:[tr]:first:*:[td]:first:rounded-ss-xl in-data-[variant=card]:*:[tr]:*:[td]:first:border-s in-data-[variant=card]:*:[tr]:first:*:[td]:border-t in-data-[variant=card]:*:[tr]:last:*:[td]:last:rounded-ee-xl in-data-[variant=card]:*:[tr]:*:[td]:last:border-e in-data-[variant=card]:*:[tr]:first:*:[td]:last:rounded-se-xl in-data-[variant=card]:*:[tr]:last:*:[td]:first:rounded-es-xl in-data-[variant=card]:*:[tr]:hover:*:[td]:bg-[color-mix(in_srgb,var(--card),var(--color-black)_2%)] in-data-[variant=card]:*:[tr]:data-[state=selected]:*:[td]:bg-[color-mix(in_srgb,var(--card),var(--color-black)_4%)] dark:in-data-[variant=card]:*:[tr]:hover:*:[td]:bg-[color-mix(in_srgb,var(--card),var(--color-white)_2%)] dark:in-data-[variant=card]:*:[tr]:data-[state=selected]:*:[td]:bg-[color-mix(in_srgb,var(--card),var(--color-white)_4%)]",
        className
      )}
      data-slot="table-body"
      {...props}
    />
  )
}

export function TableFooter({
  className,
  ...props
}: React.ComponentProps<"tfoot">): React.ReactElement {
  return (
    <tfoot
      className={cn(
        "border-t bg-transparent font-medium not-in-data-[variant=card]:bg-[color-mix(in_srgb,var(--card),var(--color-black)_2%)] in-data-[variant=card]:border-none dark:not-in-data-[variant=card]:bg-[color-mix(in_srgb,var(--card),var(--color-white)_2%)] [&>tr]:last:border-b-0",
        className
      )}
      data-slot="table-footer"
      {...props}
    />
  )
}

export function TableRow({
  className,
  ...props
}: React.ComponentProps<"tr">): React.ReactElement {
  return (
    <tr
      className={cn(
        "relative border-b transition-colors not-in-data-[variant=card]:hover:bg-[color-mix(in_srgb,var(--background),var(--color-black)_2%)] not-in-data-[variant=card]:has-aria-expanded:bg-[color-mix(in_srgb,var(--background),var(--color-black)_2%)] not-in-data-[variant=card]:data-[state=selected]:bg-[color-mix(in_srgb,var(--background),var(--color-black)_4%)] dark:not-in-data-[variant=card]:hover:bg-[color-mix(in_srgb,var(--background),var(--color-white)_2%)] dark:not-in-data-[variant=card]:has-aria-expanded:bg-[color-mix(in_srgb,var(--background),var(--color-white)_2%)] dark:not-in-data-[variant=card]:data-[state=selected]:bg-[color-mix(in_srgb,var(--background),var(--color-white)_4%)]",
        className
      )}
      data-slot="table-row"
      {...props}
    />
  )
}

export function TableHead({
  className,
  variant = "default",
  numeric = false,
  pinned = false,
  ...props
}: React.ComponentProps<"th"> & {
  /** Stays in sight while the table scrolls sideways. */
  pinned?: boolean
  variant?: "default" | "records"
  /** With `records`: the heading of a figures column, end-aligned. */
  numeric?: boolean
}): React.ReactElement {
  return (
    <th
      className={cn(
        "h-10 px-2.5 text-start align-middle leading-none font-medium whitespace-nowrap text-muted-foreground has-[[role=checkbox]]:w-px first:has-[[role=checkbox]]:pe-0 last:has-[[role=checkbox]]:ps-0 max-md:h-11",
        variant === "records" && numeric && "text-end tabular-nums",
        pinned && "sticky start-0 z-1 bg-background",
        className
      )}
      data-slot="table-head"
      data-variant={variant}
      {...props}
    />
  )
}

export function TableCell({
  className,
  variant = "default",
  wrap = false,
  pinned = false,
  ...props
}: React.ComponentProps<"td"> & {
  /** `slot`: a button fills the cell, as in the room calendar. */
  variant?: "default" | "numeric" | "slot"
  /** Stays in sight while the table scrolls sideways. */
  pinned?: boolean
  /** Let long text wrap instead of staying on one line. */
  wrap?: boolean
}): React.ReactElement {
  return (
    <td
      className={cn(
        // A row is 44px below 768px, a cell the height of it.
        "bg-clip-padding p-2.5 align-middle whitespace-nowrap in-data-[slot=table-footer]:py-3.5 in-data-[variant=card]:first:ps-[calc(--spacing(2.5)-1px)] in-data-[variant=card]:last:pe-[calc(--spacing(2.5)-1px)] has-[[role=checkbox]]:w-px first:has-[[role=checkbox]]:pe-0 last:has-[[role=checkbox]]:ps-0 max-md:h-11",
        variant === "numeric" && "text-end tabular-nums",
        variant === "slot" && "p-1",
        pinned && "sticky start-0 z-1 bg-background",
        wrap && "whitespace-normal",
        className
      )}
      data-slot="table-cell"
      data-variant={variant}
      {...props}
    />
  )
}

export function TableCaption({
  className,
  ...props
}: React.ComponentProps<"caption">): React.ReactElement {
  return (
    <caption
      className={cn(
        "mt-4 text-sm text-muted-foreground in-data-[variant=card]:my-4",
        className
      )}
      data-slot="table-caption"
      {...props}
    />
  )
}
