"use client"

import type * as React from "react"
import { HugeiconsIcon, type IconSvgElement } from "@hugeicons/react"
import {
  ArrowDown01Icon,
  ArrowExpand01Icon,
  Cancel01Icon,
  Delete02Icon,
  DragDropVerticalIcon,
  MoreHorizontalIcon,
  PlusSignIcon,
  Search01Icon,
} from "@hugeicons/core-free-icons"

import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Input } from "@/components/ui/input"
import { cn } from "@/lib/utils"

/*
 * The styled pieces of the shared database views (DESIGN.md "Database
 * views"), after Notion's tables: the bar's quiet icon buttons and rule
 * pills, view tabs, the gutter's tick box, the Open button, cell fields,
 * header and footer triggers and the card grid. The behaviour lives in
 * `components/database/`; pages never restyle these.
 */

/**
 * A quiet icon button in a database bar. Only its icon changes once
 * something is applied through it (`active`: a filter or sort in use);
 * `mark` adds a dot (a view changed from its default). Inside a
 * `DatabaseBarGroup` it is the group's first part.
 */
export function DatabaseBarButton({
  active = false,
  mark = false,
  className,
  children,
  ...props
}: React.ComponentProps<typeof Button> & {
  active?: boolean
  mark?: boolean
}) {
  return (
    <Button
      variant="ghost"
      size="icon-sm"
      className={cn(
        "relative shrink-0 text-muted-foreground in-data-[slot=database-bar-group]:h-auto in-data-[slot=database-bar-group]:rounded-none data-popup-open:bg-accent [&_svg]:transition-colors [&_svg]:duration-(--duration-quick)",
        active && "[&_svg]:text-info",
        className
      )}
      {...props}
    >
      {children}
      {mark ? (
        <span
          data-pill-arrival=""
          aria-hidden="true"
          className="absolute end-1 top-1 size-1.5 rounded-full bg-info"
        />
      ) : null}
    </Button>
  )
}

/**
 * A bar button with what was chosen through it, as one control: the
 * button, each choice, then Clear (DESIGN.md "Database views"). It widens
 * as choices are added and scrolls sideways only when the row has no room
 * left. Neutral: only the button's icon shows it is in use.
 */
export function DatabaseBarGroup({
  className,
  ...props
}: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="database-bar-group"
      className={cn(
        "inline-flex h-7 min-w-0 shrink [scrollbar-width:none] items-stretch divide-x overflow-x-auto rounded-md border bg-background text-xs",
        className
      )}
      {...props}
    />
  )
}

/**
 * One choice inside a `DatabaseBarGroup`: its parts are buttons (open its
 * options, flip a sort). Muted while it still waits for a value (`on`
 * false). It grows in when added.
 */
export function DatabasePill({
  on = false,
  className,
  ...props
}: React.ComponentProps<"div"> & { on?: boolean }) {
  return (
    <div
      data-slot="database-pill"
      data-pill-arrival=""
      className={cn(
        "inline-flex max-w-60 shrink-0 items-stretch",
        on ? "text-foreground" : "text-muted-foreground",
        className
      )}
      {...props}
    />
  )
}

/** One part of a choice: opens its options or acts on it. */
export function DatabasePillPart({
  variant = "default",
  className,
  ...props
}: React.ComponentProps<"button"> & {
  /** `icon`: a part holding only an icon, such as a sort's arrow. */
  variant?: "default" | "icon"
}) {
  return (
    <button
      type="button"
      className={cn(
        variant === "icon" ? "ps-2 pe-0.5" : "px-2",
        "inline-flex min-w-0 items-center gap-1 outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset data-popup-open:bg-accent [&_svg]:size-3.5 [&_svg]:shrink-0 [&_svg]:text-muted-foreground [&>svg:last-child:not(:first-child)]:size-3",
        className
      )}
      {...props}
    />
  )
}

/** The plain Clear at the end of a `DatabaseBarGroup`. */
export function DatabaseBarClear({
  className,
  children = "Clear",
  ...props
}: React.ComponentProps<"button">) {
  return (
    <button
      type="button"
      className={cn(
        "inline-flex shrink-0 items-center px-2 text-muted-foreground outline-none hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
        className
      )}
      {...props}
    >
      {children}
    </button>
  )
}

/**
 * The database bar's one row (`group/bar`). With `data-stack` it takes a
 * second line, where Filter and Sort (`DatabaseBarChoices`) hold their
 * choices at full width.
 */
export function DatabaseBar({
  className,
  ...props
}: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="database-bar"
      className={cn(
        "group/bar flex min-h-11 items-center gap-x-1 data-stack:flex-wrap",
        className
      )}
      {...props}
    />
  )
}

/**
 * Filter and Sort, each with what it chose. On their own line (the bar's
 * `data-stack`) they keep to the end side and wrap rather than scroll.
 */
export function DatabaseBarChoices({
  className,
  ...props
}: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="database-bar-choices"
      className={cn(
        "flex min-w-0 shrink items-center gap-1 group-data-stack/bar:order-last group-data-stack/bar:basis-full group-data-stack/bar:flex-wrap group-data-stack/bar:justify-end group-data-stack/bar:pb-2",
        className
      )}
      {...props}
    />
  )
}

/**
 * The view tabs and their "+". It takes the bar's leftover room, so the
 * buttons stay on the end side; with too little, the other tabs show their
 * icons alone (`data-labels="icons"` on `DatabaseTabList`), then the tabs
 * scroll sideways without a scrollbar while "+" stays in sight after them.
 * When Filter and Sort still cannot show their choices in full, the bar
 * gives them a line of their own.
 */
export function DatabaseTabs({
  className,
  ...props
}: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="database-tabs"
      className={cn("flex h-11 min-w-20 flex-1 items-center", className)}
      {...props}
    />
  )
}

/** The tabs themselves, which scroll sideways when even icons do not fit. */
export function DatabaseTabList({
  className,
  ...props
}: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="database-tab-list"
      className={cn(
        "flex h-full min-w-0 [scrollbar-width:none] items-stretch overflow-x-auto",
        className
      )}
      {...props}
    />
  )
}

/**
 * One view tab, underlined when it is the open view. In a tight row the
 * other tabs show their icon alone, named by their `title`.
 */
export function DatabaseTab({
  active = false,
  icon,
  label,
  caret = false,
  mark,
  className,
  ...props
}: React.ComponentProps<"button"> & {
  active?: boolean
  icon: IconSvgElement
  label: string
  /** A small icon after the name, such as the one on a shared view. */
  mark?: IconSvgElement
  /** A phone's tab opens the views list. */
  caret?: boolean
}) {
  return (
    <button
      type="button"
      className={cn(
        "group/tab relative flex shrink-0 items-center px-0.5 text-sm outline-none",
        className
      )}
      {...props}
    >
      <span
        className={cn(
          "flex h-8 min-w-0 items-center gap-1.5 rounded-md px-2 group-hover/tab:bg-accent group-focus-visible/tab:ring-2 group-focus-visible/tab:ring-ring",
          active ? "font-medium text-foreground" : "text-muted-foreground"
        )}
      >
        <HugeiconsIcon
          icon={icon}
          className="size-4 shrink-0"
          aria-hidden="true"
        />
        <span
          className={cn(
            "max-w-40 truncate",
            // The open view keeps its name; the others fold to icons.
            !active && "in-data-[labels=icons]:sr-only"
          )}
        >
          {label}
        </span>
        {mark ? (
          <HugeiconsIcon
            icon={mark}
            className={cn(
              "size-3.5 shrink-0 text-muted-foreground",
              !active && "in-data-[labels=icons]:hidden"
            )}
            aria-hidden="true"
          />
        ) : null}
        {caret ? (
          <HugeiconsIcon
            icon={ArrowDown01Icon}
            className="size-3.5 shrink-0 text-muted-foreground sm:hidden"
            aria-hidden="true"
          />
        ) : null}
      </span>
      {active ? (
        <span
          aria-hidden="true"
          className="absolute inset-x-1.5 bottom-0 h-0.5 rounded-full bg-foreground"
        />
      ) : null}
    </button>
  )
}

/** The bar's search: an icon until opened, then a small field. */
export function DatabaseSearchInput({
  className,
  onClear,
  clearLabel = "Clear search",
  ...props
}: React.ComponentProps<typeof Input> & {
  /** Shows a × while the field holds text. */
  onClear?: () => void
  clearLabel?: string
}) {
  const filled = typeof props.value === "string" && props.value !== ""
  return (
    <span
      data-search-reveal=""
      className={cn("relative flex w-36 items-center sm:w-48", className)}
    >
      <HugeiconsIcon
        icon={Search01Icon}
        className="pointer-events-none absolute start-2 z-10 size-4 text-muted-foreground"
        aria-hidden="true"
      />
      <Input
        size="sm"
        type="search"
        className={cn(
          "*:data-[slot=input]:ps-7",
          onClear && filled && "*:data-[slot=input]:pe-7"
        )}
        {...props}
      />
      {onClear && filled ? (
        <button
          type="button"
          aria-label={clearLabel}
          // Keeps the field focused, so the next search types straight in.
          onMouseDown={(event) => event.preventDefault()}
          onClick={onClear}
          className="absolute end-1 z-10 flex size-5 items-center justify-center rounded-full text-muted-foreground outline-none hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
        >
          <HugeiconsIcon
            icon={Cancel01Icon}
            className="size-3"
            aria-hidden="true"
          />
        </button>
      ) : null}
    </span>
  )
}

/**
 * A row's tick box in the gutter: shown on hover, on touch screens, and
 * whenever something is ticked (`reveal`).
 */
export function DatabaseRowCheckbox({
  reveal = false,
  className,
  ...props
}: React.ComponentProps<typeof Checkbox> & { reveal?: boolean }) {
  return (
    <Checkbox
      className={cn(
        // Fades in on hover; keeps the box's own focus-ring transition.
        "transition-[opacity,box-shadow] duration-(--duration-instant) focus-visible:opacity-100 data-indeterminate:opacity-100 print:hidden pointer-coarse:opacity-100 data-checked:opacity-100",
        reveal
          ? "opacity-100"
          : "opacity-0 group-hover/head:opacity-100 group-hover/row:opacity-100",
        className
      )}
      {...props}
    />
  )
}

/** Opens a row in the side peek; shows on the row's hover. */
export function DatabaseOpenButton({
  className,
  ...props
}: React.ComponentProps<"button">) {
  return (
    <button
      type="button"
      className={cn(
        "absolute end-1.5 top-1.5 flex h-6 items-center gap-1 rounded-md border bg-background px-1.5 text-xs font-medium text-muted-foreground opacity-0 shadow-xs/5 transition-opacity duration-(--duration-instant) outline-none group-hover/row:opacity-100 hover:bg-accent hover:text-foreground focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-ring max-md:w-6 max-md:justify-center max-md:px-0 md:top-1 print:hidden pointer-coarse:opacity-100 pointer-coarse:before:absolute pointer-coarse:before:-inset-1.5",
        className
      )}
      {...props}
    >
      <HugeiconsIcon
        icon={ArrowExpand01Icon}
        className="size-3.5"
        aria-hidden="true"
      />
      {/* Phones show the icon alone, so a nested row keeps room for its name. */}
      <span className="max-md:hidden">Open</span>
    </button>
  )
}

/**
 * The cell-action variant: a small bordered pill at a contact cell's end
 * (phone, email, link), styled like the row's Open button. It shows on the
 * cell's hover or keyboard focus and while its menu is open, and steps
 * aside while the cell's own field is being typed in. Touch screens never
 * see it: a long-press opens the same menu, anchored here, so it keeps its
 * place (`invisible`, never `hidden`).
 */
export function DatabaseCellActionBar({
  className,
  ...props
}: React.ComponentProps<"div">) {
  return (
    <div
      className={cn(
        "absolute end-1 top-1/2 flex h-6 -translate-y-1/2 items-center rounded-md border bg-background text-muted-foreground opacity-0 shadow-xs/5 transition-opacity duration-(--duration-instant) group-hover/cell:opacity-100 group-has-[input:focus,textarea:focus]/cell:invisible focus-within:opacity-100 has-data-popup-open:opacity-100 print:hidden pointer-coarse:invisible",
        className
      )}
      {...props}
    />
  )
}

/** One icon button inside the cell-action pill. */
export function DatabaseCellActionButton({
  className,
  ...props
}: React.ComponentProps<"button">) {
  return (
    <button
      type="button"
      className={cn(
        "flex size-6 items-center justify-center outline-none first:rounded-s-md last:rounded-e-md hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset data-popup-open:bg-accent data-popup-open:text-foreground [&_svg]:size-3.5",
        className
      )}
      {...props}
    />
  )
}

/** Phones get 16px typed text, so iOS does not zoom into a cell. */
const CELL_FIELD =
  "min-w-0 bg-transparent px-2 text-base outline-none sm:text-sm placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset read-only:cursor-default aria-invalid:text-destructive aria-invalid:ring-2 aria-invalid:ring-inset aria-invalid:ring-destructive/48 aria-invalid:focus-visible:ring-destructive/64"

/** A cell's one-line field. `primary` is the name column's. */
export function DatabaseCellInput({
  primary = false,
  numeric = false,
  className,
  ...props
}: React.ComponentProps<"input"> & {
  primary?: boolean
  /** A figure: aligned to the end in table numerals. */
  numeric?: boolean
}) {
  return (
    <input
      autoComplete="off"
      className={cn(
        CELL_FIELD,
        "h-9 w-full truncate md:h-8",
        primary &&
          "flex-1 font-medium placeholder:font-normal placeholder:text-muted-foreground/72",
        numeric && "text-end tabular-nums",
        className
      )}
      data-numeric={numeric || undefined}
      {...props}
    />
  )
}

/** A wrapped cell's field: grows with its text. */
export function DatabaseCellTextarea({
  primary = false,
  className,
  ...props
}: React.ComponentProps<"textarea"> & { primary?: boolean }) {
  return (
    <textarea
      rows={1}
      autoComplete="off"
      className={cn(
        CELL_FIELD,
        "[field-sizing:content] min-h-9 w-full resize-none py-2 leading-5 md:min-h-8 md:py-1.5",
        primary &&
          "flex-1 font-medium placeholder:font-normal placeholder:text-muted-foreground/72",
        className
      )}
      {...props}
    />
  )
}

/** A cell that only shows: text, chips or figures. */
export function DatabaseCellBox({
  wrapped = false,
  numeric = false,
  className,
  ...props
}: React.ComponentProps<"div"> & { wrapped?: boolean; numeric?: boolean }) {
  return (
    <div
      className={cn(
        "flex min-h-9 w-full min-w-0 items-center gap-1 px-2 md:min-h-8",
        wrapped ? "flex-wrap py-1.5" : "overflow-hidden whitespace-nowrap",
        numeric && "justify-end tabular-nums",
        className
      )}
      data-numeric={numeric || undefined}
      data-cell-box=""
      {...props}
    />
  )
}

/** A cell button that opens a choice menu (select cells). */
export function DatabaseCellButton({
  wrapped = false,
  className,
  ...props
}: React.ComponentProps<"button"> & { wrapped?: boolean }) {
  return (
    <button
      type="button"
      className={cn(
        "flex min-h-9 w-full min-w-0 items-center gap-1 px-2 text-start outline-none hover:bg-accent/48 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset data-popup-open:bg-accent md:min-h-8",
        wrapped ? "flex-wrap py-1.5" : "overflow-hidden whitespace-nowrap",
        className
      )}
      {...props}
    />
  )
}

/** A column's header: opens its menu, drags to move. */
export function DatabaseHeaderButton({
  draggable: canDrag = false,
  className,
  ...props
}: Omit<React.ComponentProps<"button">, "draggable"> & {
  draggable?: boolean
}) {
  return (
    <button
      type="button"
      className={cn(
        "flex size-full min-w-0 items-center gap-1.5 px-2 text-start text-muted-foreground outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset data-popup-open:bg-accent [&_svg]:size-4 [&_svg]:shrink-0",
        canDrag && "cursor-grab active:cursor-grabbing",
        className
      )}
      {...props}
    />
  )
}

/** A footer's "Calculate", blank until the footer is hovered. */
export function DatabaseCalcButton({
  set = false,
  className,
  ...props
}: React.ComponentProps<"button"> & { set?: boolean }) {
  return (
    <button
      type="button"
      className={cn(
        "flex h-9 w-full items-center justify-end gap-1 px-2 text-xs text-muted-foreground outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset data-popup-open:bg-accent md:h-8 print:hidden",
        !set &&
          "opacity-0 group-hover/footer:opacity-100 focus-visible:opacity-100 data-popup-open:opacity-100 pointer-coarse:opacity-100",
        className
      )}
      {...props}
    />
  )
}

/** "+ New" at the end of a table, a group or a list. */
const NEW_BUTTON_SHAPE = {
  /** A table's last row. */
  row: "",
  /** Under a board lane's cards or a gallery. */
  card: "rounded-md",
  /** A list's last line, full width with its rule. */
  line: "h-10 w-full border-b px-3 hover:bg-accent/40 md:h-10",
} as const

export function DatabaseNewButton({
  children = "New",
  shape = "row",
  className,
  ...props
}: React.ComponentProps<"button"> & { shape?: keyof typeof NEW_BUTTON_SHAPE }) {
  return (
    <button
      type="button"
      className={cn(
        "flex h-9 items-center gap-2 px-2 text-sm text-muted-foreground outline-none hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset md:h-8 print:hidden",
        NEW_BUTTON_SHAPE[shape],
        className
      )}
      {...props}
    >
      <HugeiconsIcon
        icon={PlusSignIcon}
        className="size-4 shrink-0"
        aria-hidden="true"
      />
      {children}
    </button>
  )
}

/** A card's "Move to" button, on the card's corner. */
export function DatabaseCardMenuButton({
  className,
  ...props
}: React.ComponentProps<typeof Button>) {
  return (
    <Button
      variant="ghost"
      size="icon-xs"
      className={cn(
        "absolute end-1.5 top-1.5 bg-background/80 text-muted-foreground opacity-0 backdrop-blur-sm group-hover/card:opacity-100 focus-visible:opacity-100 data-popup-open:opacity-100 pointer-coarse:opacity-100",
        className
      )}
      {...props}
    >
      <HugeiconsIcon icon={MoreHorizontalIcon} aria-hidden="true" />
    </Button>
  )
}

/** The gallery's cards, as many across as fit. */
export function DatabaseCardGrid({
  className,
  ...props
}: React.ComponentProps<"div">) {
  return (
    <div
      className={cn(
        "grid grid-cols-2 items-start gap-2 sm:grid-cols-[repeat(auto-fill,minmax(13rem,1fr))] sm:gap-3",
        className
      )}
      {...props}
    />
  )
}

/** A board column: a soft lane that lights up while a card is over it. */
export function DatabaseLane({
  over = false,
  className,
  ...props
}: React.ComponentProps<"section"> & { over?: boolean }) {
  return (
    <section
      className={cn(
        "flex max-h-full w-64 shrink-0 flex-col gap-2 rounded-lg p-1.5 transition-colors duration-(--duration-quick)",
        over ? "bg-info/8 ring-2 ring-info/32" : "bg-muted/40",
        className
      )}
      {...props}
    />
  )
}

/** One card on a board or in a gallery. */
export function DatabaseCardFrame({
  selected = false,
  peeked = false,
  muted = false,
  movable = false,
  className,
  ...props
}: React.ComponentProps<"article"> & {
  selected?: boolean
  peeked?: boolean
  muted?: boolean
  movable?: boolean
}) {
  return (
    <article
      className={cn(
        "group/card relative overflow-hidden rounded-xl border bg-background shadow-xs/5 transition-shadow hover:shadow-sm/5",
        movable && "cursor-grab active:cursor-grabbing",
        selected && "ring-2 ring-info/48",
        peeked && "ring-2 ring-ring",
        muted && "opacity-64",
        className
      )}
      {...props}
    />
  )
}

/**
 * The bar for ticked rows: it floats at the bottom of the view while
 * anything is ticked. Its parent is the view's positioned frame.
 */
export function DatabaseSelectionFrame({
  className,
  inline = false,
  ...props
}: React.ComponentProps<"div"> & {
  /**
   * Under a table inside a page or tab, in the flow, so it never covers the
   * table's few rows.
   */
  inline?: boolean
}) {
  return (
    <div
      role="toolbar"
      className={cn(
        "flex w-max max-w-full items-center gap-0.5 rounded-xl border bg-popover p-1 text-popover-foreground transition-[translate,opacity] duration-(--duration-quick) ease-(--ease-glide) starting:translate-y-2 starting:opacity-0 print:hidden",
        inline
          ? "self-start"
          : "absolute inset-x-2 bottom-4 z-20 mx-auto max-w-[calc(100%-1rem)] shadow-lg/5",
        className
      )}
      {...props}
    />
  )
}

/** A card's face: the whole card opens the record. */
export function DatabaseCardButton({
  className,
  readOnly = false,
  ...props
}: React.ComponentProps<"button"> & {
  /** A card with nothing to open: a plain block, not a button. */
  readOnly?: boolean
}) {
  const classes = cn(
    "flex w-full flex-col gap-1.5 p-2.5 text-start outline-none",
    !readOnly &&
      "focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
    className
  )
  if (readOnly) return <div className={classes} />
  return <button type="button" className={classes} {...props} />
}

/** One row of a List view: a short, chat-like line that opens the record. */
export function DatabaseListRow({
  peeked = false,
  readOnly = false,
  className,
  children,
  ...props
}: React.ComponentProps<"button"> & {
  peeked?: boolean
  /** A row with nothing to open: a plain block, not a button. */
  readOnly?: boolean
}) {
  const classes = cn(
    "flex min-h-12 w-full items-center gap-3 border-b px-2 py-1.5 text-start outline-none",
    !readOnly &&
      "hover:bg-accent/40 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
    peeked && "bg-accent",
    className
  )
  if (readOnly) return <div className={classes}>{children}</div>
  return (
    <button type="button" className={classes} {...props}>
      {children}
    </button>
  )
}

/**
 * A register's views area: it fills the height the page
 * leaves (`data-table-area`, see index.css), and its table, list, board or
 * gallery scroll inside it both ways, so a wide table scrolls sideways and
 * its header row and frozen columns stay in place. `overlay` (the selection
 * bar) floats over the bottom of the views, outside the scrolling, so it
 * stays put while the rows scroll under it.
 */
export function DatabaseFrame({
  className,
  children,
  overlay,
  loading = false,
  inline = false,
  flush = false,
  section = false,
  ...props
}: React.ComponentProps<"section"> & {
  overlay?: React.ReactNode
  /** A new search or view is loading: the last rows stay, dimmed. */
  loading?: boolean
  /**
   * A table inside a page or a tab: it takes its own height and does not
   * fit the screen, so it scrolls sideways only.
   */
  inline?: boolean
  /**
   * An inline table that is its page's own content (a brand's products):
   * no box around it, so it sits on the page like the register's table.
   */
  flush?: boolean
  /**
   * One of several registers on a page: it takes its own height, up to most
   * of a screen, and the page scrolls.
   */
  section?: boolean
}) {
  return (
    <section
      data-slot="database-frame"
      data-table-area={inline || section ? undefined : ""}
      data-section={section ? "" : undefined}
      // Focus lands here when a closed peek's row has gone.
      tabIndex={inline ? undefined : -1}
      aria-busy={loading || undefined}
      className={cn(
        "relative flex min-w-0 flex-col outline-none",
        // Inside a sheet the table takes the sheet's surface, so it does
        // not read as a darker card.
        inline &&
          "in-[[data-slot=sheet-content],[data-slot=drawer-popup]]:[--background:var(--popover)]",
        inline
          ? flush
            ? "border-y"
            : "overflow-hidden rounded-lg border"
          : section
            ? // Room for the selection bar, so it never covers the rows.
              "has-[>[role=toolbar]]:pb-16"
            : "min-h-40 flex-1",
        className
      )}
      {...props}
    >
      <div
        data-slot="database-scroll"
        className={cn(
          // A container, so a row can size itself to the visible width.
          "@container/database min-w-0 transition-opacity duration-(--duration-quick) ease-(--ease-standard)",
          // An inline table scrolls sideways only: up and down must pass
          // to the sheet or page around it, so only the sideways scroll is
          // kept from chaining (a swipe past its edge must not go back).
          inline
            ? "overflow-x-auto overflow-y-hidden overscroll-x-contain"
            : section
              ? "max-h-[70svh] overflow-auto overscroll-x-contain"
              : "min-h-0 flex-1 overflow-auto overscroll-contain",
          loading && "opacity-60"
        )}
      >
        {children}
      </div>
      {overlay}
    </section>
  )
}

/**
 * An empty table's row. The table may be far wider than the screen, so its
 * message keeps to the visible width and stays in view while the headers
 * scroll sideways (the body's padding, the 56px gutter and this cell's own).
 */
export function DatabaseEmptyRow({
  className,
  children,
  ...props
}: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="database-empty"
      className={cn(
        "flex min-h-9 flex-1 items-center border-b px-2 text-muted-foreground md:min-h-8",
        className
      )}
      {...props}
    >
      <div className="sticky start-18 w-[calc(100cqi-5rem)] max-w-full flex-none sm:start-20 sm:w-[calc(100cqi-6rem)]">
        {children}
      </div>
    </div>
  )
}

/**
 * The padding every layout's content sits in (table, list, gallery and
 * board), so switching layouts never moves the content sideways and the
 * last rows clear the selection bar.
 */
export const DATABASE_BODY = "px-2 pt-2 pb-24 in-data-section:pb-2 sm:px-4"

/** A list, gallery or board's content, padded like the table. */
export function DatabaseBody({
  className,
  ...props
}: React.ComponentProps<"div">) {
  return <div className={cn(DATABASE_BODY, className)} {...props} />
}

/*
 * A record's side peek and page, after Notion's: the peek slides in beside
 * the table without hiding it, and the page under its band draws the
 * record's picture, a large name and one line per property.
 */

/**
 * The side peek: the whole screen on a phone, a panel at the inset frame's
 * end on wider screens, beside an agent docked there. It is not modal: the
 * table beside it stays usable.
 */
export function DatabasePeekPanel({
  className,
  closing = false,
  ...props
}: React.ComponentProps<"aside"> & {
  /** Closed: it slides back out the way it came in, a little quicker. */
  closing?: boolean
}) {
  return (
    <aside
      data-slot="database-peek"
      tabIndex={-1}
      data-closing={closing || undefined}
      className={cn(
        "fixed inset-0 z-50 flex flex-col bg-background transition-[translate] duration-(--duration-moderate) ease-(--ease-enter) outline-none md:inset-y-2 md:start-auto md:end-[calc(0.5rem+var(--app-aside-space,0px))] md:z-30 md:w-(--sheet-width-profile) md:rounded-e-xl md:border-s starting:translate-x-full rtl:starting:-translate-x-full",
        closing &&
          "pointer-events-none translate-x-full duration-(--duration-quick) ease-(--ease-exit) rtl:-translate-x-full",
        className
      )}
      {...props}
    />
  )
}

/** The peek's band: close, previous and next, then the page's actions. */
export function DatabasePeekBand({
  className,
  ...props
}: React.ComponentProps<"div">) {
  return (
    <div
      className={cn(
        "flex h-(--header-band) shrink-0 items-center gap-1 border-b px-2 sm:px-3",
        className
      )}
      {...props}
    />
  )
}

/** The page under the band: it scrolls on its own. */
/** The peek's page on a record's full page: the same padding, no scrolling of its own. */
export function DatabasePageBody({
  className,
  ...props
}: React.ComponentProps<"div">) {
  return <div className={cn("px-3 pt-8 pb-16 sm:px-6", className)} {...props} />
}

export function DatabasePeekBody({
  className,
  ...props
}: React.ComponentProps<"div">) {
  return (
    <div
      className={cn(
        "min-h-0 flex-1 overflow-y-auto overscroll-contain px-3 pt-8 pb-16 sm:px-6",
        className
      )}
      {...props}
    />
  )
}

/**
 * The peek's foot: the page's own actions (Print / PDF, Save changes) stay
 * in view under the scrolling page. `unsaved` says what is waiting to be
 * saved, above the actions.
 */
export function DatabasePeekFooter({
  className,
  unsaved,
  children,
  ...props
}: Omit<React.ComponentProps<"div">, "title"> & {
  /** Said above the actions while the page holds changes not saved yet. */
  unsaved?: React.ReactNode
}) {
  return (
    <div
      data-slot="database-peek-footer"
      className={cn(
        "flex shrink-0 flex-col gap-2 border-t bg-background px-3 py-3 sm:px-6",
        className
      )}
      {...props}
    >
      {unsaved ? (
        <p role="status" className="text-xs text-muted-foreground">
          {unsaved}
        </p>
      ) : null}
      {children}
    </div>
  )
}

/** The page's name: large, edited in place. */
export function DatabaseTitleInput({
  className,
  ...props
}: React.ComponentProps<"input">) {
  return (
    <input
      autoComplete="off"
      dir="auto"
      className={cn(
        "w-full min-w-0 bg-transparent text-xl font-semibold outline-none placeholder:text-muted-foreground read-only:cursor-default",
        className
      )}
      {...props}
    />
  )
}

/**
 * A property's label: its icon and name, opening its menu. "Add a property"
 * and the hidden properties' toggle use it too, so the icons line up.
 */
export function DatabasePropertyLabel({
  className,
  ...props
}: React.ComponentProps<"button">) {
  return (
    <button
      type="button"
      className={cn(
        "flex h-9 w-full min-w-0 items-center gap-2 rounded-md px-1.5 text-start text-sm text-muted-foreground outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring data-popup-open:bg-accent md:h-8 [&_svg]:size-4 [&_svg]:shrink-0",
        className
      )}
      {...props}
    />
  )
}

/** A property's drag handle, in the gutter before its label. */
export function DatabasePropertyHandle({
  held = false,
  className,
  ...props
}: React.ComponentProps<"button"> & { held?: boolean }) {
  return (
    <button
      type="button"
      className={cn(
        "flex h-9 w-6 shrink-0 cursor-grab touch-none items-center justify-center rounded-sm text-muted-foreground/72 opacity-0 transition-opacity outline-none group-hover/row:opacity-100 hover:bg-accent hover:text-foreground focus-visible:bg-accent focus-visible:opacity-100 md:h-8 print:hidden pointer-coarse:opacity-100 [&_svg]:size-4",
        held && "cursor-grabbing bg-accent text-foreground opacity-100",
        className
      )}
      {...props}
    />
  )
}

/**
 * A table row's drag handle, in the gutter before its tick box: shown on
 * the row's hover and always on touch, with a full-height press target.
 */
export function DatabaseRowHandle({
  held = false,
  className,
  ...props
}: Omit<React.ComponentProps<"button">, "children"> & { held?: boolean }) {
  return (
    <button
      type="button"
      className={cn(
        "flex h-9 w-6 shrink-0 cursor-grab touch-none items-center justify-center rounded-sm text-muted-foreground/72 opacity-0 transition-opacity duration-(--duration-instant) outline-none group-hover/row:opacity-100 hover:bg-accent hover:text-foreground focus-visible:bg-accent focus-visible:opacity-100 md:h-8 print:hidden pointer-coarse:opacity-100 [&_svg]:size-4",
        held && "cursor-grabbing bg-accent text-foreground opacity-100",
        className
      )}
      {...props}
    >
      <HugeiconsIcon icon={DragDropVerticalIcon} aria-hidden="true" />
    </button>
  )
}

/** A property's value: the column's own cell, reading as text until used. */
export function DatabasePropertyValue({
  wrap = false,
  inset = "cell",
  className,
  ...props
}: React.ComponentProps<"div"> & {
  /**
   * Read-only values wrap instead of being cut at the end (a stacked row on
   * a phone, where a value such as "QAR 450.00 / now QAR 150.00" can be
   * longer than the row).
   */
  wrap?: boolean
  /**
   * `field` lines a cell's text up with the open fields of a task sheet's
   * property rows (`RecordFieldRow`), whose text sits 4px further in.
   */
  inset?: "cell" | "field"
}) {
  return (
    <div
      className={cn(
        // The focus ring is the value's own, so it follows the rounded hover
        // shape instead of a square one cut at the corners inside it.
        "min-w-0 flex-1 overflow-hidden rounded-md text-sm hover:bg-accent has-focus-visible:bg-background has-focus-visible:ring-2 has-focus-visible:ring-ring has-focus-visible:ring-inset has-data-popup-open:bg-accent [&_:focus-visible]:ring-0! [&_[data-numeric]]:justify-start [&_[data-numeric]]:text-start",
        inset === "field" && "ps-1",
        wrap &&
          "[&_[data-cell-box]]:flex-wrap [&_[data-cell-box]]:py-1.5 [&_[data-cell-box]]:break-words [&_[data-cell-box]]:whitespace-normal",
        className
      )}
      {...props}
    />
  )
}

/**
 * Removes a document's line (the shared lines table): at the end of the
 * line's first cell, shown on the row's hover and always on touch, like
 * Open. A line that cannot go (the last one) shows it disabled.
 */
export function DatabaseRemoveButton({
  className,
  ...props
}: Omit<React.ComponentProps<"button">, "children">) {
  return (
    <button
      type="button"
      className={cn(
        "absolute end-1 top-1 flex size-7 items-center justify-center rounded-md text-muted-foreground opacity-0 transition-opacity duration-(--duration-instant) outline-none group-hover/row:opacity-100 hover:bg-accent hover:text-destructive focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-0 md:top-0.5 print:hidden pointer-coarse:opacity-100 pointer-coarse:disabled:opacity-40 [&_svg]:size-4",
        className
      )}
      {...props}
    >
      <HugeiconsIcon icon={Delete02Icon} aria-hidden="true" />
    </button>
  )
}
