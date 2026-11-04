"use client"

import { mergeProps } from "@base-ui/react/merge-props"
import { useRender } from "@base-ui/react/use-render"
import type React from "react"
import { useSettling } from "@/hooks/use-settling"
import { cn } from "@/lib/utils"

export type TableVariant = "default" | "card"

/**
 * What makes a box the scroller of a table: the phone edge fade, or the
 * pinned column's fades and scroll timeline. `Table` puts them on its own
 * container, and `DataTableFrame` puts them on the frame that scrolls a
 * table in both directions.
 */
export function tableScrollerClasses({
  scrollHint = false,
  pinStart = false,
}: {
  scrollHint?: boolean
  pinStart?: boolean
}): string {
  return cn(
    scrollHint && !pinStart && "max-md:scroll-fade-x",
    pinStart &&
      "scroll-fade-x [--scroll-fade-s-size:0px] [scroll-timeline:--table-scroll_inline]"
  )
}

export type TableProps = React.ComponentProps<"table"> & {
  variant?: TableVariant
  render?: useRender.ComponentProps<"div">["render"]
  density?: "default" | "compact" | "compact-mobile" | "register"
  /** Fade the clipped edge while wide content scrolls sideways (phones). */
  scrollHint?: boolean
  /**
   * Each column as wide as its content; the last column takes the space
   * left over, so short values do not spread across a wide screen.
   */
  columnFit?: boolean
  /**
   * For tables with `pinned` cells: the pinned column stays in view while the
   * others scroll sideways under it, and the far edge fades at every width
   * (the near edge does not, so the pinned column stays crisp).
   */
  pinStart?: boolean
  /**
   * Grid lines: a line under every row and between every column, the outer
   * line on the table's own container (or its `DataTableFrame`). Tables in
   * sheets use it as is; registers get it through `RecordsTable`.
   */
  grid?: boolean
  /**
   * The table sits in a `DataTableFrame`, which scrolls it in both
   * directions: the container does not scroll, so the column headings stay
   * in view above the rows (see `tableScrollerClasses` for the fades).
   */
  inFrame?: boolean
}

export function Table({
  className,
  variant = "default",
  render,
  density = "default",
  scrollHint = false,
  columnFit = false,
  pinStart = false,
  grid = false,
  inFrame = false,
  ...props
}: TableProps): React.ReactElement {
  const defaultProps = {
    children: (
      <table
        className={cn(
          "w-full caption-bottom text-sm in-data-[variant=card]:border-separate in-data-[variant=card]:border-spacing-0",
          density === "compact" && "text-xs [&_td]:p-2 [&_th]:h-10 [&_th]:px-2",
          density === "compact-mobile" &&
            "max-md:[&_td]:p-2 max-md:[&_th]:px-2",
          // A register under a view row: from the tablet breakpoint every
          // row is 44px, the sidebar's row height, with small muted headings
          // like the sidebar's group labels. Phones tighten the cell sides so
          // the phone columns fit the screen instead of sliding sideways.
          density === "register" &&
            "max-md:[&_td]:px-2 md:[&_td]:h-11 md:[&_td]:py-0 max-md:[&_th]:px-2 md:[&_th]:h-11 md:[&_th]:text-xs md:[&_th]:text-muted-foreground",
          columnFit && "[&_th]:w-px [&_th:last-child]:w-auto",
          // Separate borders, so the lines stay on sticky cells: each cell
          // draws its own rule under it and beside it; the last column and
          // the last row leave the outer line to the container.
          grid &&
            "border-separate border-spacing-0 [&_tbody_tr:last-child>td]:border-b-0 [&_td]:border-b [&_td:not(:last-child)]:border-e [&_tfoot_td]:border-t [&_tfoot_td]:border-b-0 [&_th]:border-b [&_th:not(:last-child)]:border-e",
          // Headings stay in view above the rows; a pinned heading stays
          // above both.
          grid &&
            inFrame &&
            "[&_thead_th]:sticky [&_thead_th]:top-0 [&_thead_th]:z-[2] [&_thead_th]:bg-background [&_thead_th[data-pinned]]:z-[3]",
          className
        )}
        data-density={density}
        data-slot="table"
        {...props}
      />
    ),
    className: cn(
      "relative w-full",
      !inFrame && "overflow-x-auto",
      grid && !inFrame && "rounded-xl border",
      !inFrame && tableScrollerClasses({ scrollHint, pinStart })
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
  variant?: "default" | "grouped" | "muted"
}): React.ReactElement {
  return (
    <thead
      className={cn(
        // Column headings are labels, not records: no hover fill (a pinned
        // heading keeps its own, which hides the columns scrolling under it).
        "[&_tr]:border-b [&_tr]:hover:bg-transparent [&_tr]:hover:*:not-data-pinned:bg-transparent",
        variant === "grouped" && "hidden lg:table-header-group [&_tr]:border-0",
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
  // Inside `SettlingRows` the last rows wait for the next ones: no clicks,
  // no Tab stops. The headings and the pager stay usable.
  const settling = useSettling()
  return (
    <tbody
      className={cn(
        "relative before:pointer-events-none before:absolute before:inset-px before:rounded-[calc(var(--radius-xl)-1px)] before:shadow-[0_1px_--theme(--color-black/4%)] not-in-data-[variant=card]:before:hidden in-data-[variant=card]:rounded-xl in-data-[variant=card]:shadow-xs/5 dark:before:shadow-[0_-1px_--theme(--color-white/8%)] [&_tr:last-child]:border-0 in-data-[variant=card]:*:[tr]:border-0 in-data-[variant=card]:*:[tr]:*:[td]:border-b in-data-[variant=card]:*:[tr]:*:[td]:bg-card in-data-[variant=card]:*:[tr]:first:*:[td]:first:rounded-ss-xl in-data-[variant=card]:*:[tr]:*:[td]:first:border-s in-data-[variant=card]:*:[tr]:first:*:[td]:border-t in-data-[variant=card]:*:[tr]:last:*:[td]:last:rounded-ee-xl in-data-[variant=card]:*:[tr]:*:[td]:last:border-e in-data-[variant=card]:*:[tr]:first:*:[td]:last:rounded-se-xl in-data-[variant=card]:*:[tr]:last:*:[td]:first:rounded-es-xl in-data-[variant=card]:*:[tr]:hover:*:[td]:bg-[color-mix(in_srgb,var(--card),var(--color-black)_2%)] in-data-[variant=card]:*:[tr]:data-[state=selected]:*:[td]:bg-[color-mix(in_srgb,var(--card),var(--color-black)_4%)] dark:in-data-[variant=card]:*:[tr]:hover:*:[td]:bg-[color-mix(in_srgb,var(--card),var(--color-white)_2%)] dark:in-data-[variant=card]:*:[tr]:data-[state=selected]:*:[td]:bg-[color-mix(in_srgb,var(--card),var(--color-white)_4%)]",
        className
      )}
      data-slot="table-body"
      inert={settling || undefined}
      {...props}
    />
  )
}

export function TableFooter({
  className,
  variant = "default",
  ...props
}: React.ComponentProps<"tfoot"> & {
  /** `register`: a quiet summary line under a register (its total), no fill. */
  variant?: "default" | "register"
}): React.ReactElement {
  return (
    <tfoot
      className={cn(
        "border-t bg-transparent font-medium not-in-data-[variant=card]:bg-[color-mix(in_srgb,var(--card),var(--color-black)_2%)] in-data-[variant=card]:border-none dark:not-in-data-[variant=card]:bg-[color-mix(in_srgb,var(--card),var(--color-white)_2%)] [&>tr]:last:border-b-0",
        variant === "register" &&
          "text-xs font-normal text-muted-foreground tabular-nums not-in-data-[variant=card]:bg-transparent dark:not-in-data-[variant=card]:bg-transparent [&_tr]:hover:*:bg-transparent",
        className
      )}
      data-slot="table-footer"
      data-variant={variant}
      {...props}
    />
  )
}

// A row with no hover fill. It names the same variant as the row's own hover
// fill, so one replaces the other.
const rowNoHover =
  "not-in-data-[variant=card]:hover:bg-transparent dark:not-in-data-[variant=card]:hover:bg-transparent"

export function TableRow({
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
}): React.ReactElement {
  return (
    <tr
      className={cn(
        "relative border-b transition-colors not-in-data-[variant=card]:hover:bg-[color-mix(in_srgb,var(--background),var(--color-black)_2%)] not-in-data-[variant=card]:has-aria-expanded:bg-[color-mix(in_srgb,var(--background),var(--color-black)_2%)] not-in-data-[variant=card]:data-[state=selected]:bg-[color-mix(in_srgb,var(--background),var(--color-black)_4%)] dark:not-in-data-[variant=card]:hover:bg-[color-mix(in_srgb,var(--background),var(--color-white)_2%)] dark:not-in-data-[variant=card]:has-aria-expanded:bg-[color-mix(in_srgb,var(--background),var(--color-white)_2%)] dark:not-in-data-[variant=card]:data-[state=selected]:bg-[color-mix(in_srgb,var(--background),var(--color-white)_4%)]",
        variant === "empty" && rowNoHover,
        variant === "column-heading" && "bg-muted/30",
        variant === "group-heading" && "border-0 bg-muted/60",
        variant === "group-item" && "border-0",
        variant === "group-detail" && "border-0 bg-muted/20",
        variant === "tree-item" && ["border-0", rowNoHover],
        variant === "total" && ["font-heading font-medium", rowNoHover],
        // Document line items stay a table row in wide @container parents.
        // Below 42rem each row is two grid lines (item and remove, then
        // quantity, unit, price and amount); below 24rem it becomes three.
        variant === "line-item" && [
          rowNoHover,
          "@max-2xl:grid @max-2xl:grid-cols-[5rem_minmax(0,1fr)_7rem_minmax(0,auto)_auto] @max-2xl:items-end @max-2xl:gap-x-3 @max-2xl:gap-y-2 @max-2xl:py-3 @max-2xl:[grid-template-areas:'item_item_item_item_remove'_'qty_unit_price_amount_amount'] @max-sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] @max-sm:[grid-template-areas:'item_item_remove'_'qty_unit_unit'_'price_amount_amount']",
        ],
        className
      )}
      data-slot="table-row"
      data-variant={variant}
      {...props}
    />
  )
}

/**
 * A cell of the column a `pinStart` table keeps in view: a square of page
 * colour, so the columns scrolling under it stay hidden, with the row's
 * hover and selection fill on a layer above (`--pinned-fill`, mixed over the
 * page colour like the row's own fill), and the scrolled columns fading just
 * past its edge (`pinned-edge`).
 */
const pinnedCell = "pinned-edge sticky start-0 z-[1]"
const pinnedRowFill =
  "[tr:is(:hover,:has([aria-expanded=true]))>&]:[--pinned-fill:color-mix(in_srgb,var(--background),var(--color-black)_2%)] dark:[tr:is(:hover,:has([aria-expanded=true]))>&]:[--pinned-fill:color-mix(in_srgb,var(--background),var(--color-white)_2%)] [tr[data-state=selected]>&]:[--pinned-fill:color-mix(in_srgb,var(--background),var(--color-black)_4%)] dark:[tr[data-state=selected]>&]:[--pinned-fill:color-mix(in_srgb,var(--background),var(--color-white)_4%)] [tr:is(:hover,[data-state=selected],:has([aria-expanded=true]))>&]:bg-background before:transition-colors"

type RecordColumnProps = {
  columnWidth?: "identity" | "compact" | "money"
  hideOnMobile?: boolean
  /** Shown from 1280px only; for detail columns a caller folds into another cell. */
  hideBelowWide?: boolean
  numeric?: boolean
  /** The column a `pinStart` table keeps in view (its first). */
  pinned?: boolean
}

export function TableHead({
  className,
  variant = "default",
  columnWidth,
  hideOnMobile = false,
  hideBelowWide = false,
  numeric = false,
  pinned = false,
  printHidden = false,
  ...props
}: React.ComponentProps<"th"> &
  RecordColumnProps & {
    variant?: "default" | "records"
    printHidden?: boolean
  }): React.ReactElement {
  return (
    <th
      className={cn(
        "h-10 px-2.5 text-start align-middle leading-none font-medium whitespace-nowrap text-muted-foreground has-[[role=checkbox]]:w-px first:has-[[role=checkbox]]:pe-0 last:has-[[role=checkbox]]:ps-0 max-md:h-11",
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
        pinned && pinnedCell,
        printHidden && "no-print",
        className
      )}
      data-pinned={pinned || undefined}
      data-slot="table-head"
      data-variant={variant}
      {...props}
    />
  )
}

export function TableCell({
  className,
  variant = "default",
  columnWidth,
  hideOnMobile = false,
  hideBelowWide = false,
  numeric = false,
  pinned = false,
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
} & RecordColumnProps): React.ReactElement {
  return (
    <td
      className={cn(
        // A row is 44px below 768px, a cell the height of it. The line-item
        // cells size themselves once their row turns into a grid.
        "bg-clip-padding p-2.5 align-middle whitespace-nowrap in-data-[slot=table-footer]:py-3.5 in-data-[variant=card]:first:ps-[calc(--spacing(2.5)-1px)] in-data-[variant=card]:last:pe-[calc(--spacing(2.5)-1px)] has-[[role=checkbox]]:w-px first:has-[[role=checkbox]]:pe-0 last:has-[[role=checkbox]]:ps-0 max-md:h-11",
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
          "@max-2xl:h-auto @max-2xl:p-0 @max-2xl:[grid-area:qty]",
        variant === "line-item-unit" &&
          "@max-2xl:h-auto @max-2xl:p-0 @max-2xl:[grid-area:unit]",
        variant === "line-item-price" &&
          "@max-2xl:h-auto @max-2xl:p-0 @max-2xl:[grid-area:price]",
        variant === "line-item-identity" &&
          "whitespace-normal @max-2xl:h-auto @max-2xl:p-0 @max-2xl:[grid-area:item]",
        variant === "line-item-amount" &&
          "text-end tabular-nums @max-2xl:flex @max-2xl:h-auto @max-2xl:min-h-9 @max-2xl:flex-col @max-2xl:items-end @max-2xl:justify-end @max-2xl:p-0 @max-2xl:[grid-area:amount]",
        variant === "line-item-action" &&
          "text-end @max-2xl:h-auto @max-2xl:self-start @max-2xl:p-0 @max-2xl:[grid-area:remove]",
        // A pinned cell draws its shade past its edge, so its content
        // truncates itself instead (the customer name does).
        variant === "records" && !wrap && !pinned && "max-w-[16rem] truncate",
        variant === "records" &&
          hideOnMobile &&
          !hideBelowWide &&
          "hidden md:table-cell",
        variant === "records" && hideBelowWide && "hidden xl:table-cell",
        wrap && "whitespace-normal",
        tone === "destructive" && "font-medium text-destructive-foreground",
        variant === "records" &&
          columnWidth === "identity" &&
          "max-w-[28rem] min-w-56 whitespace-normal",
        variant === "records" && columnWidth === "compact" && "w-28",
        variant === "records" && columnWidth === "money" && "w-32",
        variant === "records" &&
          (columnWidth === "money" || numeric) &&
          "text-end tabular-nums",
        pinned && [pinnedCell, pinnedRowFill],
        printHidden && "no-print",
        className
      )}
      data-pinned={pinned || undefined}
      data-slot="table-cell"
      data-variant={variant}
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
              className={cn(
                "pointer-events-none absolute inset-y-0 h-full w-8 overflow-visible stroke-border rtl:-scale-x-100",
                treeLevel === 1 ? "start-2" : "start-10"
              )}
              fill="none"
              preserveAspectRatio="none"
              viewBox="0 0 32 48"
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
