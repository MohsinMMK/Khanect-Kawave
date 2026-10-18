"use client"

import * as React from "react"
import { cn } from "cn"

function Table({
  className,
  density = "default",
  scrollHint = false,
  ...props
}: React.ComponentProps<"table"> & {
  density?: "default" | "compact" | "compact-mobile" | "register"
  /** Fade the clipped edge while wide content scrolls sideways (phones). */
  scrollHint?: boolean
}) {
  return (
    <div
      data-slot="table-container"
      className={cn(
        "relative w-full overflow-x-auto",
        scrollHint && "max-md:scroll-fade-x"
      )}
    >
      <table
        data-slot="table"
        data-density={density}
        className={cn(
          "w-full caption-bottom text-sm",
          density === "compact" && "text-xs [&_td]:p-2 [&_th]:h-10 [&_th]:px-2",
          density === "compact-mobile" &&
            "max-md:[&_td]:p-2 max-md:[&_th]:px-2",
          // A register under a view row: from the tablet breakpoint every
          // row is 44px, the sidebar's row step, with small muted headings
          // like the sidebar's group labels.
          density === "register" &&
            "md:[&_td]:h-11 md:[&_td]:py-0 md:[&_th]:h-11 md:[&_th]:text-xs md:[&_th]:text-muted-foreground",
          className
        )}
        {...props}
      />
    </div>
  )
}

function TableHeader({
  className,
  variant = "default",
  ...props
}: React.ComponentProps<"thead"> & {
  variant?: "default" | "grouped" | "muted" | "borderless"
}) {
  return (
    <thead
      data-slot="table-header"
      data-variant={variant}
      className={cn(
        // Column headings are labels, not records: no hover fill.
        "[&_tr]:border-b [&_tr]:hover:bg-transparent [&_tr]:hover:*:bg-transparent",
        variant === "grouped" && "hidden lg:table-header-group [&_tr]:border-0",
        variant === "muted" && "bg-muted/30",
        // No rule under the column headings (registers drawn without lines).
        variant === "borderless" && "[&_tr]:border-0",
        className
      )}
      {...props}
    />
  )
}

function TableBody({ className, ...props }: React.ComponentProps<"tbody">) {
  return (
    <tbody
      data-slot="table-body"
      className={cn("[&_tr:last-child]:border-0", className)}
      {...props}
    />
  )
}

function TableFooter({ className, ...props }: React.ComponentProps<"tfoot">) {
  return (
    <tfoot
      data-slot="table-footer"
      className={cn(
        "border-t bg-muted/50 font-medium [&>tr]:last:border-b-0",
        className
      )}
      {...props}
    />
  )
}

function TableRow({
  className,
  variant = "default",
  ...props
}: React.ComponentProps<"tr"> & {
  variant?:
    | "default"
    | "empty"
    | "column-heading"
    | "group-heading"
    | "group-item"
    | "group-detail"
    | "tree-item"
    | "total"
    | "line-item"
    | "borderless"
}) {
  return (
    <tr
      data-slot="table-row"
      data-variant={variant}
      className={cn(
        "border-b transition-colors hover:bg-muted/50 has-aria-expanded:bg-muted/50 data-[state=selected]:bg-muted",
        variant === "empty" && "hover:bg-transparent",
        variant === "column-heading" && "bg-muted/30",
        variant === "group-heading" && "border-0 bg-muted/60",
        variant === "group-item" && "border-0",
        variant === "group-detail" && "border-0 bg-muted/20",
        variant === "tree-item" && "border-0 hover:bg-transparent",
        variant === "total" && "font-heading font-medium hover:bg-transparent",
        // Register rows without dividers; hover and selection still mark the
        // row. The cells carry the fill so its ends take the preset's rounded
        // shape (a row's own background cannot be rounded).
        variant === "borderless" &&
          "border-0 *:transition-colors *:first:rounded-s-2xl *:last:rounded-e-2xl hover:bg-transparent hover:*:bg-muted/50 has-aria-expanded:bg-transparent has-aria-expanded:*:bg-muted/50 data-[state=selected]:bg-transparent data-[state=selected]:*:bg-muted",
        // Document line items stay a table row in wide @container parents.
        // Below 42rem each row is two grid lines (item and remove, then
        // quantity, unit, price and amount); below 24rem it becomes three.
        variant === "line-item" &&
          "hover:bg-transparent @max-2xl:grid @max-2xl:grid-cols-[5rem_minmax(0,1fr)_7rem_minmax(0,auto)_auto] @max-2xl:items-end @max-2xl:gap-x-3 @max-2xl:gap-y-2 @max-2xl:py-3 @max-2xl:[grid-template-areas:'item_item_item_item_remove'_'qty_unit_price_amount_amount'] @max-sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] @max-sm:[grid-template-areas:'item_item_remove'_'qty_unit_unit'_'price_amount_amount']",
        className
      )}
      {...props}
    />
  )
}

type RecordColumnProps = {
  columnWidth?: "identity" | "compact" | "money"
  hideOnMobile?: boolean
  /** Shown from 1280px only; for detail columns a caller folds into another cell. */
  hideBelowWide?: boolean
  numeric?: boolean
}

function TableHead({
  className,
  variant = "default",
  columnWidth,
  hideOnMobile = false,
  hideBelowWide = false,
  numeric = false,
  printHidden = false,
  ...props
}: React.ComponentProps<"th"> &
  RecordColumnProps & {
    variant?: "default" | "records"
    printHidden?: boolean
  }) {
  return (
    <th
      data-slot="table-head"
      data-variant={variant}
      className={cn(
        "h-12 px-3 text-start align-middle font-medium whitespace-nowrap text-foreground [&:has([role=checkbox])]:pe-0",
        variant === "records" &&
          hideOnMobile &&
          !hideBelowWide &&
          "hidden md:table-cell",
        variant === "records" && hideBelowWide && "hidden xl:table-cell",
        variant === "records" && columnWidth === "identity" && "min-w-56",
        variant === "records" && columnWidth === "compact" && "w-28",
        variant === "records" && columnWidth === "money" && "w-32",
        variant === "records" &&
          (columnWidth === "money" || numeric) &&
          "text-end tabular-nums",
        printHidden && "no-print",
        className
      )}
      {...props}
    />
  )
}

function TableCell({
  className,
  variant = "default",
  columnWidth,
  hideOnMobile = false,
  hideBelowWide = false,
  numeric = false,
  wrap = false,
  printHidden = false,
  tone = "default",
  treeLevel = 1,
  treeLast = false,
  parentContinues = false,
  branchHidden = false,
  children,
  ...props
}: React.ComponentProps<"td"> & {
  variant?:
    | "default"
    | "flush"
    | "numeric"
    | "group-heading"
    | "group-detail"
    | "tree-connector"
    | "catalog-branch"
    | "nested-empty"
    | "tree-action"
    | "records"
    | "row-actions"
    | "catalog-actions"
    | "line-item-quantity"
    | "line-item-unit"
    | "line-item-price"
    | "line-item-identity"
    | "line-item-amount"
    | "line-item-action"
  treeLevel?: 1 | 2
  treeLast?: boolean
  parentContinues?: boolean
  branchHidden?: boolean
  wrap?: boolean
  printHidden?: boolean
  tone?: "default" | "destructive"
} & RecordColumnProps) {
  return (
    <td
      data-slot="table-cell"
      data-variant={variant}
      className={cn(
        "p-3 align-middle whitespace-nowrap [&:has([role=checkbox])]:pe-0",
        variant === "flush" && "p-0",
        variant === "numeric" && "text-end tabular-nums",
        variant === "group-heading" && "py-0",
        variant === "group-detail" && "py-2 ps-12 whitespace-normal",
        variant === "tree-connector" &&
          "relative whitespace-normal before:pointer-events-none before:absolute before:inset-s-5 before:top-0 before:bottom-0 before:border-s before:border-border after:pointer-events-none after:absolute after:inset-s-5 after:top-1/2 after:w-6 after:border-t after:border-border",
        variant === "row-actions" && "w-20 text-end md:w-16",
        variant === "catalog-actions" && "w-40 text-end md:w-36",
        variant === "catalog-branch" && "relative whitespace-normal",
        variant === "catalog-branch" && treeLevel === 1 && "ps-12",
        variant === "catalog-branch" && treeLevel === 2 && "ps-20",
        variant === "nested-empty" && "ps-12 whitespace-normal",
        variant === "tree-action" && "py-2 ps-8",
        // Cells of a compact `line-item` row (see TableRow grid areas).
        variant === "line-item-quantity" &&
          "@max-2xl:p-0 @max-2xl:[grid-area:qty]",
        variant === "line-item-unit" &&
          "@max-2xl:p-0 @max-2xl:[grid-area:unit]",
        variant === "line-item-price" &&
          "@max-2xl:p-0 @max-2xl:[grid-area:price]",
        variant === "line-item-identity" &&
          "whitespace-normal @max-2xl:p-0 @max-2xl:[grid-area:item]",
        variant === "line-item-amount" &&
          "text-end tabular-nums @max-2xl:flex @max-2xl:min-h-9 @max-2xl:flex-col @max-2xl:items-end @max-2xl:justify-end @max-2xl:p-0 @max-2xl:[grid-area:amount]",
        variant === "line-item-action" &&
          "text-end @max-2xl:self-start @max-2xl:p-0 @max-2xl:[grid-area:remove]",
        variant === "records" && !wrap && "max-w-[16rem] truncate",
        variant === "records" &&
          hideOnMobile &&
          !hideBelowWide &&
          "hidden md:table-cell",
        variant === "records" && hideBelowWide && "hidden xl:table-cell",
        wrap && "whitespace-normal",
        tone === "destructive" && "font-medium text-destructive",
        variant === "records" &&
          columnWidth === "identity" &&
          "max-w-[28rem] min-w-56 whitespace-normal",
        variant === "records" && columnWidth === "compact" && "w-28",
        variant === "records" && columnWidth === "money" && "w-32",
        variant === "records" &&
          (columnWidth === "money" || numeric) &&
          "text-end tabular-nums",
        printHidden && "no-print",
        className
      )}
      {...props}
    >
      {variant === "catalog-branch" ? (
        <>
          {parentContinues ? (
            <span
              aria-hidden="true"
              className="pointer-events-none absolute inset-y-0 inset-s-5 border-s border-border"
            />
          ) : null}
          {!branchHidden ? (
            <svg
              aria-hidden="true"
              fill="none"
              viewBox="0 0 32 48"
              preserveAspectRatio="none"
              className={cn(
                "pointer-events-none absolute inset-y-0 h-full w-8 overflow-visible stroke-border rtl:-scale-x-100",
                treeLevel === 1 ? "start-2" : "start-10"
              )}
            >
              <path
                d="M12 0 V16 Q12 24 20 24 H32"
                vectorEffect="non-scaling-stroke"
              />
              {!treeLast ? (
                <path d="M12 16 V48" vectorEffect="non-scaling-stroke" />
              ) : null}
            </svg>
          ) : null}
        </>
      ) : null}
      {children}
    </td>
  )
}

function TableCaption({
  className,
  ...props
}: React.ComponentProps<"caption">) {
  return (
    <caption
      data-slot="table-caption"
      className={cn("mt-4 text-sm text-muted-foreground", className)}
      {...props}
    />
  )
}

export {
  Table,
  TableHeader,
  TableBody,
  TableFooter,
  TableHead,
  TableRow,
  TableCell,
  TableCaption,
}
