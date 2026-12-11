import {
  memo,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
} from "react"
import { flushSync } from "react-dom"
import { useVirtualizer } from "@tanstack/react-virtual"
import { HugeiconsIcon } from "@hugeicons/react"
import {
  ArrowDown01Icon,
  ArrowRight01Icon,
  ArrowUp01Icon,
  LockIcon,
  PlusSignIcon,
} from "@hugeicons/core-free-icons"

import { Button } from "@/components/ui/button"
import {
  DATABASE_BODY,
  DatabaseBarButton,
  DatabaseEmptyRow,
  DatabaseHeaderButton,
  DatabaseNewButton,
  DatabaseOpenButton,
  DatabaseRowCheckbox,
  DatabaseRowHandle,
} from "@/components/ui/database"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Skeleton } from "@/components/ui/skeleton"
import { cn } from "@/lib/utils"

import { OptionChip } from "./database-cells"
import { CalculateCell, ColumnMenu } from "./database-column-menu"
import { activeRules } from "./database-engine"
import { DatabasePanelPopover } from "./database-property-panel"
import {
  MAX_COLUMN_WIDTH,
  MIN_COLUMN_WIDTH,
  collapseKey,
  columnHidden,
  columnLabel,
  fixedShape,
  groupRows,
  shownRows,
  viewColumns,
  viewRules,
  viewSorts,
  isPanelAction,
  type DatabaseAddAction,
  type DatabaseEditStart,
  type DatabaseColumn,
  type DatabaseFilter,
  type DatabaseGroup,
  type DatabaseOption,
  type DatabaseRowDetail,
  type DatabaseRowProps,
  type DatabaseTree,
} from "./database-model"
import { DatabaseFoldButton, DatabaseSubRowCount } from "./database-sub-rows"
import {
  estimateLine,
  rowLines,
  useDatabaseBranches,
  type DatabaseBranches,
  type DatabaseFold,
  type DatabaseLine,
} from "./database-tree"
import { foldStart, nameStart, useUnfolded } from "./use-unfolded"
import { useSortableDrag } from "./use-sortable-drag"
import type { DatabaseViews } from "./use-database-views"

/*
 * The shared table (DESIGN.md "Database views"), after Notion's: a start
 * gutter with the tick box (and a drag handle where rows keep their own
 * order), the title column with Open, cells the page describes, a header
 * menu per column, a resize edge, a "+" for hidden properties, groups that
 * fold, a New line and a footer of calculations. Wide screens can freeze
 * columns up to one; phones scroll the table sideways. With `tree`, a row
 * unfolds to its children, to any depth; with `detail`, to an inner area
 * (contract in `database-model.ts`, lines in `database-tree.ts`). A long
 * table draws only the lines on screen.
 */

/** The start gutter (w-14) that holds each row's handle and tick box. */
const GUTTER = 56
/** The narrow gutter of an inline table with nothing to tick or move. */
const NARROW_GUTTER = 8
const CELL = "shrink-0 border-e border-b w-(--cell-w)"
/** Where arrow up and down land in a cell, best first. */
const FIELD_ORDER = [
  "input:not([type='hidden'])",
  "textarea",
  "button:not([aria-haspopup='menu'])",
]

/**
 * Past this many lines the table draws only the lines on screen (and a
 * few either side); shorter tables draw every line.
 */
export const DATABASE_WINDOW_FROM = 80
/** Lines drawn beyond each edge of the screen, so fast scrolling stays filled. */
const WINDOW_OVERSCAN = 12
/** Lines drawn on the first paint of a long table, before its frame is measured. */
const WINDOW_FIRST_PAINT = 60

/**
 * Where each column sits: its width, and for frozen columns (wide screens
 * only) the offset that keeps them in place as the table scrolls sideways.
 */
type Frame = { width: number; start: number; frozen: boolean; edge: boolean }

function framesFor<R>(
  columns: readonly DatabaseColumn<R>[],
  frozenColumn: string | null
) {
  const frozenTo = frozenColumn
    ? columns.findIndex((column) => column.id === frozenColumn)
    : -1
  const frames: Record<string, Frame> = {}
  let start = GUTTER
  columns.forEach((column, index) => {
    const frozen = index <= frozenTo
    frames[column.id] = {
      width: column.width,
      start,
      frozen,
      edge: index === frozenTo,
    }
    if (frozen) start += column.width
  })
  return { frames, anyFrozen: frozenTo >= 0 }
}

/** Classes for a cell in a frozen column: it stays put on wide screens. */
function frozenClass(frame: Frame, layer: string) {
  return cn(
    frame.frozen && cn("md:sticky md:start-(--frozen-start)", layer),
    frame.edge && "md:border-e-foreground/16"
  )
}

/** A peeked or ticked row's tint, on top of its opaque frozen cells. */
function tintOf(peeked: boolean, selected: boolean) {
  return (
    (peeked || selected) &&
    cn(
      "md:before:pointer-events-none md:before:absolute md:before:inset-0",
      peeked ? "md:before:bg-accent" : "md:before:bg-info/8"
    )
  )
}

/** The scrolling frame the table sits in, measured for the window. */
type ScrollFrame = {
  scroller: HTMLElement | null
  /** Where the body starts inside the frame's scrolled content. */
  margin: number
  width: number
  height: number
  /** The table's own start padding. */
  inset: number
}

/** The view's scrolling frame, else the nearest ancestor that scrolls. */
function scrollParentOf(element: HTMLElement): HTMLElement | null {
  const frame = element.closest<HTMLElement>('[data-slot="database-scroll"]')
  if (frame) return frame
  for (
    let parent = element.parentElement;
    parent;
    parent = parent.parentElement
  ) {
    const overflow = getComputedStyle(parent).overflowY
    if (overflow === "auto" || overflow === "scroll") return parent
  }
  return null
}

function measureFrame(table: HTMLElement, body: HTMLElement): ScrollFrame {
  const scroller = scrollParentOf(table)
  const inset = parseFloat(getComputedStyle(table).paddingInlineStart) || 0
  if (!scroller) return { scroller, margin: 0, width: 0, height: 0, inset }
  const margin = Math.round(
    body.getBoundingClientRect().top -
      scroller.getBoundingClientRect().top +
      scroller.scrollTop
  )
  return {
    scroller,
    margin,
    width: scroller.clientWidth,
    height: scroller.clientHeight,
    inset,
  }
}

function sameFrame(a: ScrollFrame | null, b: ScrollFrame) {
  return (
    a !== null &&
    a.scroller === b.scroller &&
    a.margin === b.margin &&
    a.width === b.width &&
    a.height === b.height &&
    a.inset === b.inset
  )
}

/** "lines" → "Lines", for a region's name. */
function capitalized(word: string) {
  return word.charAt(0).toUpperCase() + word.slice(1)
}

type DatabaseTableProps<R> = {
  views: DatabaseViews
  /** Every column the register has; the view picks, orders and names. */
  columns: readonly DatabaseColumn<R>[]
  /** The rows the view shows, already filtered, searched and sorted. */
  rows: readonly R[]
  rowId: (row: R) => string
  /** The row's name, for screen readers ("Select Ahmed"). */
  rowLabel: (row: R) => string
  filters?: readonly DatabaseFilter[]
  groups?: readonly DatabaseGroup<R>[]
  /** The ticked rows; leave `onSelect` out for a table with no tick boxes. */
  selected?: readonly string[]
  onSelect?: (ids: string[]) => void
  /**
   * A table inside a page or a tab rather than a register's whole screen:
   * it takes its own height and the page's width, with no padding, and has
   * no gutter unless rows can be ticked or moved.
   */
  inline?: boolean
  /** The row open in the side peek. */
  peekId?: string | null
  /**
   * Leave out when a row has nothing to open (a read-only report): there is
   * no Open button and pressing a row does nothing.
   */
  onOpen?: (row: R) => void
  /** False for a read-only report: no drag handle, rows keep their order. */
  reorderable?: boolean
  /** "New" under the table, or in a group with that group's value. */
  onNew?: (groupValue: string | null) => void
  newLabel?: string
  /**
   * The header's "+" also offers this: a property the shop adds itself
   * ("New property"), or several ("New brand property", "New model
   * property"). Leave out when the viewer may not add one.
   */
  addProperty?: DatabaseAddAction | readonly DatabaseAddAction[]
  /** Archived or void rows read quieter. */
  rowMuted?: (row: R) => boolean
  /** Extra attributes on a row, such as a `data-` mark its page finds. */
  rowProps?: (row: R) => DatabaseRowProps
  /**
   * Rows can be dragged into their own order while nothing sorts or groups
   * them; by default the view keeps it (`views.moveRow`, with the rows
   * passed through `viewRows`). `within` is every row id in its order.
   */
  onMoveRow?: (id: string, to: number, within: string[]) => void
  /** What an empty view says. */
  empty?: ReactNode
  /** Under the footer, such as "Load more". */
  after?: ReactNode
  /**
   * The table does not hold every row (more load on demand): the footer's
   * Sum and Average say "of loaded rows" rather than read as the total.
   */
  partial?: boolean
  /**
   * Rows unfold to their real children, to any depth, in memory or loaded
   * page by page (`DatabaseTree`). The view's Sub-items switch turns it off.
   */
  tree?: DatabaseTree<R>
  /** Rows unfold to an inner area instead, such as an invoice's lines. */
  detail?: DatabaseRowDetail<R>
  /**
   * The lazy branches, when the register loads them itself (so ticking
   * walks the same rows); else the table loads them.
   */
  branches?: DatabaseBranches<R>
  /** The unfolded rows' ids, when the page keeps them; else the table does. */
  unfolded?: readonly string[]
  onUnfoldedChange?: (ids: string[]) => void
  /**
   * Each top row shows its place (1, 2, 3…) at the start of the gutter, under
   * a "#" heading; where rows can be dragged the number gives way to the
   * handle on hover. Off by default.
   */
  rowNumbers?: boolean
  /**
   * A totals line over every record, from the server (`DatabaseTotals`), in
   * place of the footer's calculations: what the rows are under the title
   * column and each total under its own column. Off by default.
   */
  totals?: DatabaseTotals
}

/** The totals line under a table (`totals`). */
export type DatabaseTotals = {
  /** Under the title column, such as "238 invoices · 10 shown". */
  label: ReactNode
  /** Column id to its total, such as `{ total: "QAR 412,880.00" }`. */
  values: Readonly<Record<string, ReactNode>>
}

export function DatabaseTable<R>({
  views,
  columns: allColumns,
  rows,
  rowId,
  rowLabel,
  filters = [],
  groups = [],
  selected = [],
  onSelect,
  inline = false,
  peekId = null,
  onOpen,
  reorderable = true,
  onNew,
  newLabel = "New",
  addProperty: addPropertyProp,
  rowMuted,
  rowProps,
  onMoveRow,
  empty = "Nothing matches this view.",
  after,
  partial = false,
  tree,
  detail,
  branches: branchesProp,
  unfolded: unfoldedIds,
  onUnfoldedChange,
  rowNumbers = false,
  totals,
}: DatabaseTableProps<R>) {
  const view = views.active
  const addProperties: readonly DatabaseAddAction[] = !addPropertyProp
    ? []
    : Array.isArray(addPropertyProp)
      ? addPropertyProp
      : [addPropertyProp as DatabaseAddAction]
  const tableRef = useRef<HTMLDivElement>(null)
  const bodyRef = useRef<HTMLDivElement>(null)
  const lastTicked = useRef<string | null>(null)
  /** A column's width while its edge is dragged; the view saves it on release. */
  const [liveWidth, setLiveWidth] = useState<{
    column: string
    width: number
  } | null>(null)
  // Built once per view, columns and dragged width, so rows that did not
  // change skip their render (`TableRow` is memoised).
  const columns = useMemo(
    () =>
      viewColumns(allColumns, view).map((column) =>
        liveWidth?.column === column.id
          ? { ...column, width: liveWidth.width }
          : column
      ),
    [allColumns, view, liveWidth]
  )
  const shown = columns.map((column) => column.id)
  const { frames, anyFrozen } = useMemo(
    () => framesFor(columns, view.frozen),
    [columns, view.frozen]
  )
  const hiddenColumns = allColumns
    .filter((column) => columnHidden(column, view))
    .map((column) => ({ ...column, label: columnLabel(column, view) }))
  const ids = rows.map(rowId)
  const selectedIds = new Set(selected)
  const { unfolded, toggleUnfolded } = useUnfolded(
    unfoldedIds,
    onUnfoldedChange
  )
  // The view's Sub-items switch: off shows every row flat.
  const nestingOn = view.subItems !== false
  const activeTree = nestingOn ? tree : undefined
  const activeDetail = nestingOn ? detail : undefined
  const nested = Boolean(activeTree || activeDetail)
  const ownBranches = useDatabaseBranches({
    rows,
    rowId,
    tree: branchesProp ? undefined : activeTree,
    unfolded,
  })
  const branches = branchesProp ?? ownBranches
  // Rows as shown, children after their parent: what ticking walks.
  const visible = shownRows(rows, rowId, activeTree, unfolded, branches)
  const tickable = visible.map((entry) => entry.id)
  const rowIndex = new Map(tickable.map((id, index) => [id, index]))
  // A top row's place among the rows, for `rowNumbers`.
  const rowPlace = rowNumbers
    ? new Map(rows.map((row, index) => [rowId(row), index + 1]))
    : null
  const allSelected =
    tickable.length > 0 && tickable.every((id) => selectedIds.has(id))
  const group = groups.find((g) => g.id === view.group) ?? null
  const moveRow = onMoveRow ?? views.moveRow
  // A fixed-shape view keeps its rows' and columns' order.
  const fixed = fixedShape(view)
  const canMoveRows =
    reorderable && !fixed && !view.sort && !group && rows.length > 1

  const columnDrag = useSortableDrag<string>({
    axis: "x",
    keys: shown.slice(1),
    getGroup: (key) =>
      Array.from(
        tableRef.current?.querySelectorAll<HTMLElement>(
          `[data-col="${key}"]`
        ) ?? []
      ),
    onDrop: (key, to, within) => {
      const next = within.filter((column) => column !== key)
      next.splice(to, 0, key)
      views.setOrder([shown[0], ...next])
    },
  })
  const rowDrag = useSortableDrag<string>({
    axis: "y",
    keys: ids,
    getGroup: (id) =>
      Array.from(
        tableRef.current?.querySelectorAll<HTMLElement>(
          `[data-drag="${id}"]`
        ) ?? []
      ),
    onDrop: (id, to, within) => moveRow(id, to, within),
  })
  const dragging = columnDrag.heldKey !== null || rowDrag.heldKey !== null
  const narrowGutter = inline && !onSelect && !canMoveRows
  const gutter = cn(
    "shrink-0 bg-background print:hidden",
    narrowGutter ? "w-2" : "w-14",
    anyFrozen && "start-0 md:sticky"
  )

  // ---- The lines the body draws, in order.
  const sections = group ? groupRows(rows, group) : null
  const lineArgs = {
    rowId,
    tree: activeTree,
    detail: activeDetail,
    unfolded,
    branches,
  }
  const lines: DatabaseLine<R>[] = []
  if (sections) {
    for (const { option, rows: sectionRows } of sections) {
      // A group: its heading, then (unless folded) its rows, a New that
      // starts in it, and its own calculations as subtotals.
      const key = collapseKey(option.value)
      const collapsed = view.collapsed.includes(key)
      lines.push({
        kind: "heading",
        key: `|group|${key}`,
        option,
        count: sectionRows.length,
        groupKey: key,
        collapsed,
      })
      if (collapsed) continue
      lines.push(
        ...rowLines({ ...lineArgs, rows: sectionRows, prefix: `${key}:` })
      )
      if (onNew && !option.noNew) {
        lines.push({
          kind: "new",
          key: `|new|${key}`,
          groupValue: option.value || null,
        })
      }
      lines.push({ kind: "footer", key: `|footer|${key}`, rows: sectionRows })
    }
  } else {
    lines.push(...rowLines({ ...lineArgs, rows }))
  }

  // ---- The window: past `DATABASE_WINDOW_FROM` lines, only those on screen.
  const [frame, setFrame] = useState<ScrollFrame | null>(null)
  const [, setResized] = useState(0)
  /**
   * A drag needs every row in place, so the window is off from the press
   * of a drag handle until the row settles.
   */
  const [dragAll, setDragAll] = useState<"off" | "pressed" | "held">("off")
  if (dragAll === "pressed" && dragging) setDragAll("held")
  if (dragAll === "held" && !dragging) setDragAll("off")
  const long = lines.length > DATABASE_WINDOW_FROM
  const windowed =
    long &&
    dragAll === "off" &&
    frame !== null &&
    frame.scroller !== null &&
    frame.height > 0
  // oxlint-disable-next-line react/incompatible-library -- the window's measurements change on scroll; this component is not memoized by design
  const virtualizer = useVirtualizer<HTMLElement, HTMLDivElement>({
    count: lines.length,
    enabled: windowed,
    getScrollElement: () => frame?.scroller ?? null,
    estimateSize: (index) => estimateLine(lines[index]),
    getItemKey: (index) => lines[index]?.key ?? index,
    overscan: WINDOW_OVERSCAN,
    scrollMargin: frame?.margin ?? 0,
    initialRect: { width: frame?.width ?? 0, height: frame?.height ?? 0 },
    useFlushSync: false,
  })

  // Measure the frame after every render (cheap), so the window follows
  // the toolbar, filters and banners above the table.
  // oxlint-disable-next-line react-hooks/exhaustive-deps -- measures layout after every render on purpose; the update below is guarded so it settles
  useLayoutEffect(() => {
    const table = tableRef.current
    const body = bodyRef.current
    if (!table || !body) return
    const next = measureFrame(table, body)
    if (!sameFrame(frame, next)) setFrame(next)
  })
  const scroller = frame?.scroller ?? null
  useEffect(() => {
    if (!scroller || typeof ResizeObserver === "undefined") return
    const observer = new ResizeObserver(() => setResized((n) => n + 1))
    observer.observe(scroller)
    return () => observer.disconnect()
  }, [scroller])

  // Previous and Next in the peek can reach a row off screen: bring it in.
  const lastPeek = useRef(peekId)
  useLayoutEffect(() => {
    if (lastPeek.current === peekId) return
    lastPeek.current = peekId
    if (!windowed || peekId === null) return
    const index = lines.findIndex(
      (line) => line.kind === "row" && line.id === peekId
    )
    if (index >= 0) virtualizer.scrollToIndex(index, { align: "auto" })
  })

  /** Turns the window off before a row drag starts, until it settles. */
  function holdAllForDrag() {
    if (!windowed) return
    flushSync(() => setDragAll("pressed"))
    const release = () => {
      window.removeEventListener("pointerup", release, true)
      window.removeEventListener("pointercancel", release, true)
      // A press that never became a drag lets the window back.
      window.setTimeout(() =>
        setDragAll((state) => (state === "pressed" ? "off" : state))
      )
    }
    window.addEventListener("pointerup", release, true)
    window.addEventListener("pointercancel", release, true)
  }

  const items = windowed ? virtualizer.getVirtualItems() : []
  const drawn: number[] = windowed
    ? items.map((item) => item.index)
    : Array.from(
        { length: long && !frame ? WINDOW_FIRST_PAINT : lines.length },
        (_, index) => index
      )
  const margin = frame?.margin ?? 0
  const total = windowed ? virtualizer.getTotalSize() : 0
  const spaceBefore = items.length ? items[0].start - margin : 0
  const spaceAfter = windowed
    ? items.length
      ? Math.max(0, total - (items[items.length - 1].end - margin))
      : total
    : 0
  // An inner area spans what is on screen, not the whole wide table.
  const detailWidth =
    frame && frame.width > 0
      ? `${Math.max(
          0,
          frame.width -
            (narrowGutter ? NARROW_GUTTER : GUTTER) -
            2 * frame.inset
        )}px`
      : "100%"

  function toggle(id: string, range: boolean) {
    const from = lastTicked.current
      ? (rowIndex.get(lastTicked.current) ?? -1)
      : -1
    if (!onSelect) return
    if (range && from >= 0) {
      const to = rowIndex.get(id) ?? -1
      const span = tickable.slice(Math.min(from, to), Math.max(from, to) + 1)
      onSelect([...new Set([...selected, ...span])])
    } else {
      onSelect(
        selectedIds.has(id)
          ? selected.filter((s) => s !== id)
          : [...selected, id]
      )
    }
    lastTicked.current = id
  }

  // Row handlers that keep their identity across renders and read this
  // render's state when called, so a memoised row is not redrawn for them.
  const latest = useRef({
    toggle,
    onOpen,
    toggleUnfolded,
    holdAllForDrag,
    startRowDrag: rowDrag.start,
    ids,
    moveRow,
  })
  useLayoutEffect(() => {
    latest.current = {
      toggle,
      onOpen,
      toggleUnfolded,
      holdAllForDrag,
      startRowDrag: rowDrag.start,
      ids,
      moveRow,
    }
  })
  const rowActions = useMemo<RowActions<R>>(
    () => ({
      toggle: (id, range) => latest.current.toggle(id, range),
      open: (row) => latest.current.onOpen?.(row),
      unfold: (id, open) => latest.current.toggleUnfolded(id, open),
      pressHandle: (event, id) => {
        latest.current.holdAllForDrag()
        latest.current.startRowDrag(event, id)
      },
      moveBy: (id, step) => {
        const { ids: order, moveRow: move } = latest.current
        const to = order.indexOf(id) + step
        if (to < 0 || to >= order.length) return false
        move(id, to, order)
        return true
      },
    }),
    []
  )

  /** ↑ and ↓ move to the same column in the row above or below. */
  function moveBetweenRows(event: KeyboardEvent<HTMLDivElement>) {
    const step =
      event.key === "ArrowUp" ? -1 : event.key === "ArrowDown" ? 1 : 0
    const target = event.target as HTMLElement
    if (
      !step ||
      event.defaultPrevented ||
      event.altKey ||
      event.metaKey ||
      event.ctrlKey ||
      event.shiftKey ||
      target instanceof HTMLTextAreaElement ||
      target.isContentEditable ||
      target.getAttribute("aria-expanded") === "true" ||
      target.getAttribute("aria-haspopup") === "menu"
    ) {
      return
    }
    const cell = target.closest<HTMLElement>("[data-cell-col]")
    const row = cell?.closest<HTMLElement>("[data-row]")
    if (!cell || !row || !tableRef.current) return
    const allRows = Array.from(
      tableRef.current.querySelectorAll<HTMLElement>("[data-row]")
    )
    const next = allRows[allRows.indexOf(row) + step]
    const nextCell = next?.querySelector(
      `[data-cell-col="${cell.dataset.cellCol}"]`
    )
    // The cell's own field: its text box first, else its button.
    const field = FIELD_ORDER.map((selector) =>
      nextCell?.querySelector<HTMLElement>(selector)
    ).find(Boolean)
    if (!field) return
    event.preventDefault()
    field.focus()
  }

  /** Notion's "New" line under the last row (of the table or a group). */
  const newLine = (groupValue: string | null) =>
    onNew ? (
      <div role="row" className="flex print:hidden">
        <span aria-hidden="true" className={gutter} />
        <div role="cell" className="flex flex-1 border-b">
          {/* The label stays in view while the table scrolls sideways. */}
          <DatabaseNewButton
            className="sticky start-14"
            onClick={() => onNew(groupValue)}
          >
            {newLabel}
          </DatabaseNewButton>
        </div>
      </div>
    ) : null

  /** The server's totals over every record, in place of the footer. */
  const totalsLine = totals ? (
    <div
      role="row"
      data-slot="database-totals"
      className="sticky bottom-0 z-20 flex border-t bg-background print:hidden"
    >
      <span aria-hidden="true" className={gutter} />
      {columns.map((column) => (
        <div
          key={column.id}
          role="cell"
          data-col={column.title ? undefined : column.id}
          className={cn(
            "flex h-10 w-(--cell-w) shrink-0 items-center bg-background px-2 text-sm",
            column.title
              ? "text-muted-foreground"
              : column.numeric
                ? "justify-end font-medium tabular-nums"
                : "",
            frozenClass(frames[column.id], "z-10")
          )}
          style={
            {
              "--cell-w": `${frames[column.id].width}px`,
              "--frozen-start": `${frames[column.id].start}px`,
            } as CSSProperties
          }
        >
          {column.title ? (
            <span className="truncate">{totals.label}</span>
          ) : (
            totals.values[column.id]
          )}
        </div>
      ))}
    </div>
  ) : null

  /** Notion's footer: a calculation under each column, for these rows. */
  const footer = (footRows: readonly R[]) => (
    <div role="row" className="group/footer flex print:hidden">
      <span aria-hidden="true" className={gutter} />
      {columns.map((column) => (
        <div
          key={column.id}
          role="cell"
          data-col={column.title ? undefined : column.id}
          className={cn(
            "w-(--cell-w) shrink-0 bg-background",
            frozenClass(frames[column.id], "z-10")
          )}
          style={
            {
              "--cell-w": `${frames[column.id].width}px`,
              // Used only where the cell is sticky (frozen, wide screens).
              "--frozen-start": `${frames[column.id].start}px`,
            } as CSSProperties
          }
        >
          <CalculateCell
            views={views}
            column={column}
            rows={footRows}
            partial={partial}
          />
        </div>
      ))}
    </div>
  )

  /**
   * A line inside an unfolded branch that is not a row (loading, an error,
   * Load more, empty): set in line with the children's names, and kept in
   * view while the table scrolls sideways.
   */
  const branchLine = (depth: number, content: ReactNode, button = false) => (
    <div role="row" className="flex">
      <span aria-hidden="true" className={gutter} />
      <div role="cell" className="flex flex-1 border-b">
        <div
          className="sticky start-14 flex h-9 items-center gap-2 ps-(--name-start) pe-2 text-muted-foreground md:h-8"
          style={
            {
              // Text lines up with the names; a button's own padding does.
              "--name-start": `${nameStart(depth) + (button ? 0 : 8)}px`,
            } as CSSProperties
          }
        >
          {content}
        </div>
      </div>
    </div>
  )

  const renderLine = (line: DatabaseLine<R>): ReactNode => {
    switch (line.kind) {
      case "heading":
        return (
          <div role="row" className="flex">
            <span aria-hidden="true" className={gutter} />
            <div role="rowheader" className="flex flex-1 border-b pt-4 pb-1">
              <span className="sticky start-14 -ms-1.5">
                <GroupHeading
                  option={line.option}
                  count={line.count}
                  collapsed={line.collapsed}
                  onToggle={() => views.toggleCollapsed(line.groupKey)}
                />
              </span>
            </div>
          </div>
        )
      case "row": {
        const { row, id, depth, fold } = line
        return (
          <TableRow
            row={row}
            id={id}
            depth={depth}
            nested={nested}
            rowIndex={(rowIndex.get(id) ?? 0) + 2}
            number={depth === 0 ? rowPlace?.get(id) : undefined}
            fold={fold ?? null}
            name={rowLabel(row) || "Untitled"}
            columns={columns}
            frames={frames}
            gutter={gutter}
            wrap={view.wrap}
            selected={selectedIds.has(id)}
            selectable={Boolean(onSelect)}
            anySelected={selected.length > 0}
            peeked={peekId === id}
            peekOpen={peekId !== null}
            muted={rowMuted?.(row) ?? false}
            attributes={rowProps?.(row)}
            canMove={canMoveRows && depth === 0}
            held={depth === 0 && rowDrag.heldKey === id}
            heldColumn={columnDrag.heldKey}
            openable={Boolean(onOpen)}
            actions={rowActions}
          />
        )
      }
      case "detail": {
        const name = rowLabel(line.row) || "Untitled"
        const noun = activeDetail?.noun[1] ?? "details"
        return (
          <div className="flex">
            <span aria-hidden="true" className={gutter} />
            <div className="min-w-0 flex-1 border-b">
              {/* The inner area spans the screen and scrolls on its own. */}
              <div
                role="region"
                aria-label={`${capitalized(noun)} of ${name}`}
                className="sticky start-14 w-(--detail-w) overflow-x-auto py-2 ps-(--name-start) pe-2"
                style={
                  {
                    "--name-start": `${nameStart(line.depth)}px`,
                  } as CSSProperties
                }
              >
                {activeDetail?.render(line.row)}
              </div>
            </div>
          </div>
        )
      }
      case "loading":
        return branchLine(
          line.depth,
          <>
            <Skeleton className="h-3.5 w-40" />
            {line.first ? (
              <span className="sr-only">Loading {line.noun}…</span>
            ) : null}
          </>
        )
      case "error":
        return branchLine(
          line.depth,
          <>
            <span role="alert">Could not load {line.noun}.</span>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={line.retry}
            >
              Try again
            </Button>
          </>
        )
      case "more":
        return branchLine(
          line.depth,
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={line.loading}
            onClick={line.onLoad}
          >
            {line.loading ? `Loading ${line.noun}…` : `Load more ${line.noun}`}
          </Button>,
          true
        )
      case "empty":
        return branchLine(line.depth, <span>No {line.noun} yet</span>)
      case "add":
        return (
          <div role="row" className="flex print:hidden">
            <span aria-hidden="true" className={gutter} />
            <div role="cell" className="flex flex-1 border-b">
              <DatabaseNewButton
                // In line with the children's names.
                className="sticky start-14 ms-(--name-start)"
                style={
                  {
                    "--name-start": `${nameStart(line.depth)}px`,
                  } as CSSProperties
                }
                onClick={line.onSelect}
              >
                {line.label}
              </DatabaseNewButton>
            </div>
          </div>
        )
      case "new":
        return newLine(line.groupValue)
      case "footer":
        // The totals line stands for the whole register, not each group.
        return totals ? null : footer(line.rows)
      case "gap":
        return <div className="h-4" aria-hidden="true" />
    }
  }

  // A top row and every line under it move together when it is dragged,
  // so consecutive lines of one block share a wrapper.
  const runs: {
    key: string
    rootKey: string | null
    rootId: string | null
    indices: number[]
  }[] = []
  for (const index of drawn) {
    const line = lines[index]
    if (!line) continue
    const rootKey = "rootKey" in line ? line.rootKey : null
    const last = runs[runs.length - 1]
    if (rootKey !== null && last?.rootKey === rootKey) {
      last.indices.push(index)
    } else {
      runs.push({
        key: rootKey === null ? line.key : `drag:${rootKey}`,
        rootKey,
        rootId: "rootId" in line ? line.rootId : null,
        indices: [index],
      })
    }
  }
  const drawLine = (index: number) => (
    <div
      key={lines[index].key}
      data-index={windowed ? index : undefined}
      ref={windowed ? virtualizer.measureElement : undefined}
    >
      {renderLine(lines[index])}
    </div>
  )

  return (
    <div
      ref={tableRef}
      data-slot="database-table"
      // Rows may carry a level, open or closed and selected only in a tree
      // grid; a flat table stays a plain table.
      role={nested ? "treegrid" : "table"}
      aria-label={view.name}
      aria-rowcount={visible.length + 1}
      aria-multiselectable={nested && onSelect ? "true" : undefined}
      onKeyDown={moveBetweenRows}
      className={cn(
        "w-max min-w-full text-sm",
        !inline && DATABASE_BODY,
        dragging && "select-none"
      )}
      style={{ "--detail-w": detailWidth } as CSSProperties}
    >
      {/* Column headers stay in view while the rows scroll. */}
      <div role="rowgroup" className="sticky top-0 z-20 bg-background">
        <div role="row" className="group/head flex">
          <div
            role="cell"
            className={cn(
              gutter,
              "relative z-10 flex items-center justify-end pe-1.5"
            )}
          >
            {rowNumbers ? (
              <span
                aria-hidden="true"
                data-slot="row-number-heading"
                className="absolute start-0.5 w-6 text-center text-xs text-muted-foreground"
              >
                #
              </span>
            ) : null}
            {rows.length && onSelect ? (
              <DatabaseRowCheckbox
                aria-label="Select all rows"
                checked={allSelected}
                indeterminate={!allSelected && selected.length > 0}
                reveal={selected.length > 0}
                onCheckedChange={() => onSelect?.(allSelected ? [] : tickable)}
              />
            ) : null}
          </div>
          {columns.map((column) => (
            <ColumnHeader
              key={column.id}
              views={views}
              column={column}
              shown={shown}
              filter={filters.find((f) => f.id === column.filter)}
              group={groups.find((g) => g.id === column.group)}
              frame={frames[column.id]}
              onResizePreview={(width) =>
                setLiveWidth(
                  width === null ? null : { column: column.id, width }
                )
              }
              held={columnDrag.heldKey === column.id}
              dimmed={dragging && columnDrag.heldKey !== column.id}
              rows={rows}
              onDragStart={
                column.title || fixed
                  ? undefined
                  : (event, openMenu) =>
                      columnDrag.start(event, column.id, openMenu)
              }
            />
          ))}
          <div
            role="cell"
            className="flex h-9 w-9 shrink-0 items-center justify-center border-y md:h-8 print:hidden"
          >
            {hiddenColumns.length || addProperties.length ? (
              <AddPropertyMenu
                views={views}
                hiddenColumns={hiddenColumns}
                addProperties={addProperties}
              />
            ) : null}
          </div>
          <span
            aria-hidden="true"
            className="min-w-8 flex-1 border-y print:hidden"
          />
        </div>
      </div>

      <div ref={bodyRef} role="rowgroup">
        {/* Room for the lines above and below the window, so the scroll
            bar keeps the whole table's length. */}
        <div
          aria-hidden="true"
          className="h-(--space)"
          style={{ "--space": `${spaceBefore}px` } as CSSProperties}
        />
        {runs.map((run) =>
          run.rootId === null ? (
            drawLine(run.indices[0])
          ) : (
            <div
              key={run.key}
              data-drag={run.rootId}
              className={cn(
                "relative",
                rowDrag.heldKey === run.rootId && "z-20 opacity-50",
                dragging &&
                  rowDrag.heldKey !== run.rootId &&
                  "pointer-events-none"
              )}
            >
              {run.indices.map(drawLine)}
            </div>
          )
        )}
        <div
          aria-hidden="true"
          className="h-(--space)"
          style={{ "--space": `${spaceAfter}px` } as CSSProperties}
        />
        {rows.length === 0 ? (
          <div role="row" className="flex">
            <span aria-hidden="true" className={gutter} />
            <DatabaseEmptyRow role="cell">{empty}</DatabaseEmptyRow>
          </div>
        ) : null}
      </div>

      {/* Grouped, each group has its own New; the footer is the total. */}
      {sections ? <div className="h-4" aria-hidden="true" /> : newLine(null)}
      {totalsLine ?? footer(rows)}
      {after ? (
        <div className="sticky start-0 w-fit ps-14 pt-3 print:hidden">
          {after}
        </div>
      ) : null}
    </div>
  )
}

/** A group's heading, shared by the table and the list: chevron, chip, count. */
export function GroupHeading({
  option,
  count,
  collapsed,
  onToggle,
}: {
  option: DatabaseOption
  count: number | string
  collapsed: boolean
  onToggle: () => void
}) {
  return (
    <button
      type="button"
      aria-expanded={!collapsed}
      onClick={onToggle}
      className="flex h-9 items-center gap-2 rounded-md px-1.5 text-start text-sm outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring"
    >
      <HugeiconsIcon
        icon={ArrowRight01Icon}
        className={cn(
          "size-4 shrink-0 text-muted-foreground transition-transform duration-(--duration-quick) rtl:-scale-x-100",
          !collapsed && "rotate-90 rtl:-rotate-90"
        )}
        aria-hidden="true"
      />
      {option.value ? (
        <OptionChip option={option} />
      ) : (
        <span className="text-muted-foreground">{option.label}</span>
      )}
      <span className="text-muted-foreground tabular-nums">{count}</span>
    </button>
  )
}

/**
 * The "+" after the last column: hidden properties to show again, and the
 * add actions. An add action with a panel (New property) opens it where
 * this menu was, as Notion's does.
 */
function AddPropertyMenu<R>({
  views,
  hiddenColumns,
  addProperties,
}: {
  views: DatabaseViews
  hiddenColumns: readonly DatabaseColumn<R>[]
  addProperties: readonly DatabaseAddAction[]
}) {
  const [menuOpen, setMenuOpen] = useState(false)
  // The open panel's label; its action is read from this render's props so
  // it sees the properties as they are now, not as when it opened.
  const [panelLabel, setPanelLabel] = useState<string | null>(null)
  const panel =
    addProperties
      .filter(isPanelAction)
      .find((action) => action.label === panelLabel) ?? null
  const anchorRef = useRef<HTMLDivElement>(null)
  // A property added from the panel pushes the + to the right, maybe out
  // of the table's view; bring it back so the panel stays beside it, as
  // Notion scrolls to the new column. Runs after every render, a no-op
  // while the + is in view.
  useEffect(() => {
    if (panel)
      anchorRef.current?.scrollIntoView({ block: "nearest", inline: "nearest" })
  })
  return (
    <div ref={anchorRef} className="flex">
      <DropdownMenu open={menuOpen} onOpenChange={setMenuOpen}>
        <DropdownMenuTrigger
          render={
            <DatabaseBarButton
              aria-label={
                addProperties.length ? "Add a property" : "Show a property"
              }
            />
          }
        >
          <HugeiconsIcon icon={PlusSignIcon} aria-hidden="true" />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" width="auto" className="w-56">
          {hiddenColumns.length ? (
            <DropdownMenuGroup>
              <DropdownMenuLabel>Hidden properties</DropdownMenuLabel>
              {hiddenColumns.map((column) => (
                <DropdownMenuItem
                  key={column.id}
                  onClick={() => views.toggleHidden(column.id)}
                >
                  <HugeiconsIcon icon={column.icon} aria-hidden="true" />
                  {column.label}
                </DropdownMenuItem>
              ))}
            </DropdownMenuGroup>
          ) : null}
          {addProperties.length ? (
            <>
              {hiddenColumns.length ? <DropdownMenuSeparator /> : null}
              {addProperties.map((action) => (
                <DropdownMenuItem
                  key={action.label}
                  onClick={() => {
                    if (isPanelAction(action)) setPanelLabel(action.label)
                    else action.onSelect()
                  }}
                >
                  <HugeiconsIcon icon={PlusSignIcon} aria-hidden="true" />
                  {action.label}
                </DropdownMenuItem>
              ))}
            </>
          ) : null}
        </DropdownMenuContent>
      </DropdownMenu>
      <DatabasePanelPopover
        anchor={anchorRef}
        open={panel !== null}
        label={panel?.label ?? "New property"}
        onClose={() => setPanelLabel(null)}
      >
        {panel
          ? panel.panel({
              onClose: () => setPanelLabel(null),
              onBack: () => {
                setPanelLabel(null)
                setMenuOpen(true)
              },
            })
          : null}
      </DatabasePanelPopover>
    </div>
  )
}

/**
 * A column's header: press it for its menu, drag it sideways to move the
 * whole column (header and cells together), drag its end edge to resize it.
 */
function ColumnHeader<R>({
  views,
  column,
  shown,
  filter,
  group,
  frame,
  onResizePreview,
  held,
  dimmed,
  rows,
  onDragStart,
}: {
  views: DatabaseViews
  column: DatabaseColumn<R>
  shown: readonly string[]
  filter?: DatabaseFilter
  group?: DatabaseGroup<R>
  frame: Frame
  /** The width shown while the edge is dragged; null when it ends. */
  onResizePreview: (width: number | null) => void
  held: boolean
  dimmed: boolean
  /** The table's rows, for a rule's value list in the header menu. */
  rows?: readonly R[]
  /** Missing for the title (it stays first) and in a fixed-shape view. */
  onDragStart?: (
    event: PointerEvent<HTMLDivElement>,
    openMenu: () => void
  ) => void
}) {
  const [menuOpen, setMenuOpen] = useState(false)
  // Edit property's panel, open where the menu was.
  const [editing, setEditing] = useState<{ start?: DatabaseEditStart } | null>(
    null
  )
  const headerRef = useRef<HTMLDivElement>(null)
  const view = views.active
  // Every sort key marks its column; only the first sets aria-sort.
  const sorts = viewSorts(view)
  const sort = sorts.find((key) => key.column === column.id)
  const sorted = sort !== undefined
  const primary = sorts[0]?.column === column.id
  const filtered =
    (filter ? Boolean(view.filters[filter.id]?.length) : false) ||
    activeRules(viewRules(view), [column]).length > 0

  return (
    <div
      ref={headerRef}
      role="columnheader"
      aria-sort={
        sort && primary
          ? sort.dir === "asc"
            ? "ascending"
            : "descending"
          : undefined
      }
      data-col={column.title ? undefined : column.id}
      className={cn(
        CELL,
        "relative h-9 border-t bg-background md:h-8",
        frozenClass(frame, "z-10"),
        held && "z-20 opacity-50",
        dimmed && "pointer-events-none"
      )}
      style={
        {
          "--cell-w": `${frame.width}px`,
          // Used only where the cell is sticky (frozen, wide screens).
          "--frozen-start": `${frame.start}px`,
        } as CSSProperties
      }
      onPointerDownCapture={(event) => {
        // A finger swipes the table sideways; on touch screens columns move
        // from their menu (Move left / Move right) instead. The resize edge
        // has its own drag, and presses inside the open menu are the menu's.
        if (
          !onDragStart ||
          !event.currentTarget.contains(event.target as Node) ||
          event.pointerType === "touch" ||
          (event.target as HTMLElement).closest("[data-resize]")
        ) {
          return
        }
        onDragStart(event, () => setMenuOpen(true))
      }}
    >
      <DropdownMenu open={menuOpen} onOpenChange={setMenuOpen}>
        <DropdownMenuTrigger
          render={
            <DatabaseHeaderButton
              draggable={Boolean(onDragStart)}
              title={column.valueLock ?? column.hint}
            />
          }
        >
          <HugeiconsIcon icon={column.icon} aria-hidden="true" />
          <span className="truncate">{column.label}</span>
          {column.valueLock ? (
            <HugeiconsIcon
              icon={LockIcon}
              className="size-3 shrink-0 text-muted-foreground/72"
              aria-label={column.valueLock}
            />
          ) : null}
          {sorted || filtered ? (
            <span className="ms-auto flex shrink-0 items-center gap-0.5 text-info-foreground print:hidden">
              {sort ? (
                <HugeiconsIcon
                  icon={sort.dir === "asc" ? ArrowUp01Icon : ArrowDown01Icon}
                  className="size-3.5"
                  aria-label={
                    sort.dir === "asc"
                      ? "Sorted ascending"
                      : "Sorted descending"
                  }
                />
              ) : null}
              {filtered ? (
                <span
                  role="img"
                  className="size-1.5 rounded-full bg-current"
                  aria-label="Filtered"
                />
              ) : null}
            </span>
          ) : null}
        </DropdownMenuTrigger>
        {menuOpen ? (
          <ColumnMenu
            views={views}
            column={column}
            shown={shown}
            filter={filter}
            group={group}
            rows={rows}
            onClose={() => setMenuOpen(false)}
            onEdit={
              column.edit
                ? (start) => {
                    setMenuOpen(false)
                    setEditing({ start })
                  }
                : undefined
            }
          />
        ) : null}
      </DropdownMenu>
      {column.edit ? (
        <DatabasePanelPopover
          anchor={headerRef}
          open={editing !== null}
          label={column.edit.label}
          onClose={() => setEditing(null)}
        >
          {editing
            ? column.edit.panel({
                start: editing.start,
                onReplace: views.replaceColumn,
                onClose: () => setEditing(null),
                onBack: () => {
                  setEditing(null)
                  setMenuOpen(true)
                },
              })
            : null}
        </DatabasePanelPopover>
      ) : null}
      <ResizeHandle
        label={column.label}
        width={column.width}
        onPreview={onResizePreview}
        onResize={(width) => views.setWidth(column.id, width)}
      />
    </div>
  )
}

/**
 * The column's end edge: drag to resize, or arrow keys when focused. While
 * dragging, the table shows the new width (`onPreview`) and the view saves
 * it once, on release; Escape puts the old width back.
 */
function ResizeHandle({
  label,
  width,
  onPreview,
  onResize,
}: {
  label: string
  width: number
  onPreview: (width: number | null) => void
  onResize: (width: number) => void
}) {
  const start = useRef<{ x: number; width: number; last: number } | null>(null)
  const stopEscape = useRef<(() => void) | null>(null)
  const [active, setActive] = useState(false)
  const rtl = () => document.dir === "rtl"

  useEffect(() => () => stopEscape.current?.(), [])

  /** Ends the drag; `keep` saves the shown width, otherwise it goes back. */
  function end(keep: boolean) {
    const drag = start.current
    start.current = null
    stopEscape.current?.()
    setActive(false)
    if (keep && drag && drag.last !== drag.width) onResize(drag.last)
    onPreview(null)
  }

  return (
    <div
      data-resize=""
      role="separator"
      aria-orientation="vertical"
      aria-label={`Resize ${label}`}
      aria-valuenow={width}
      tabIndex={0}
      className="group/resize absolute inset-y-0 -end-1.5 z-10 flex w-3 cursor-col-resize touch-none justify-center outline-none max-md:hidden"
      onPointerDown={(event) => {
        if (event.button !== 0) return
        event.preventDefault()
        event.stopPropagation()
        event.currentTarget.setPointerCapture(event.pointerId)
        start.current = { x: event.clientX, width, last: width }
        setActive(true)
        // Escape cancels the drag before anything else (a peek) sees it.
        const onKey = (press: globalThis.KeyboardEvent) => {
          if (press.key !== "Escape") return
          press.preventDefault()
          press.stopPropagation()
          end(false)
        }
        window.addEventListener("keydown", onKey, true)
        stopEscape.current = () => {
          window.removeEventListener("keydown", onKey, true)
          stopEscape.current = null
        }
      }}
      onPointerMove={(event) => {
        const drag = start.current
        if (!drag) return
        const moved = (event.clientX - drag.x) * (rtl() ? -1 : 1)
        const next = Math.round(
          Math.min(
            MAX_COLUMN_WIDTH,
            Math.max(MIN_COLUMN_WIDTH, drag.width + moved)
          )
        )
        if (next === drag.last) return
        drag.last = next
        onPreview(next)
      }}
      onPointerUp={() => end(true)}
      onPointerCancel={() => end(false)}
      onLostPointerCapture={() => {
        if (start.current) end(true)
      }}
      onKeyDown={(event) => {
        const step =
          event.key === "ArrowRight" ? 16 : event.key === "ArrowLeft" ? -16 : 0
        if (!step) return
        event.preventDefault()
        onResize(width + step * (rtl() ? -1 : 1))
      }}
    >
      <span
        className={cn(
          "h-full w-0.5 rounded-full bg-info opacity-0 transition-opacity group-hover/resize:opacity-100 group-focus-visible/resize:opacity-100",
          active && "opacity-100"
        )}
      />
    </div>
  )
}

/**
 * What a row's controls do, by row id: one object for the whole table
 * that keeps its identity, so rows are redrawn only when their own props
 * change.
 */
type RowActions<R> = {
  toggle: (id: string, range: boolean) => void
  open: (row: R) => void
  unfold: (id: string, open: boolean) => void
  pressHandle: (event: PointerEvent<HTMLButtonElement>, id: string) => void
  /** Moves the row by one with the arrow keys; false at either end. */
  moveBy: (id: string, step: number) => boolean
}

type TableRowProps<R> = {
  row: R
  id: string
  /** 0 for a top row, 1 for its children, and so on. */
  depth: number
  /** The table nests rows: room for the fold button before each name. */
  nested: boolean
  /** The row's place among the shown rows, the header being 1. */
  rowIndex: number
  /** The shown row number (`rowNumbers`), top rows only. */
  number?: number
  /** The fold button of a row that holds children or an inner area. */
  fold: DatabaseFold | null
  name: string
  columns: readonly DatabaseColumn<R>[]
  frames: Record<string, Frame>
  gutter: string
  wrap: readonly string[]
  selected: boolean
  selectable: boolean
  anySelected: boolean
  peeked: boolean
  peekOpen: boolean
  muted: boolean
  attributes?: DatabaseRowProps
  canMove: boolean
  held: boolean
  heldColumn: string | null
  /** The table opens rows (`onOpen`). */
  openable: boolean
  actions: RowActions<R>
}

function sameAttributes(
  a: DatabaseRowProps | undefined,
  b: DatabaseRowProps | undefined
) {
  if (a === b) return true
  if (!a || !b) return false
  const keys = Object.keys(a) as (keyof DatabaseRowProps)[]
  return (
    keys.length === Object.keys(b).length &&
    keys.every((key) => a[key] === b[key])
  )
}

function sameFold(a: DatabaseFold | null, b: DatabaseFold | null) {
  if (a === b) return true
  if (!a || !b) return false
  return a.open === b.open && a.count === b.count && a.noun === b.noun
}

/**
 * Rows built fresh each render (`rowProps`, a fold) compare by their
 * fields; everything else by identity.
 */
function sameRowProps<R>(a: TableRowProps<R>, b: TableRowProps<R>) {
  for (const key of Object.keys(a) as (keyof TableRowProps<R>)[]) {
    if (key === "attributes") {
      if (!sameAttributes(a.attributes, b.attributes)) return false
    } else if (key === "fold") {
      if (!sameFold(a.fold, b.fold)) return false
    } else if (!Object.is(a[key], b[key])) return false
  }
  return Object.keys(a).length === Object.keys(b).length
}

const TableRow = memo(TableRowView, sameRowProps) as typeof TableRowView

function TableRowView<R>({
  row,
  id,
  depth,
  nested,
  rowIndex,
  number,
  fold,
  name,
  columns,
  frames,
  gutter,
  wrap,
  selected,
  selectable,
  anySelected,
  peeked,
  peekOpen,
  muted,
  attributes,
  canMove,
  held,
  heldColumn,
  openable,
  actions,
}: TableRowProps<R>) {
  const tint = tintOf(peeked, selected)
  const onOpen = openable ? () => actions.open(row) : undefined
  const unfold = (open: boolean) => actions.unfold(id, open)
  const [titleColumn, ...rest] = columns
  const title = frames[titleColumn.id]

  /** → unfolds and ← folds from the row's tick box, handle or Open. */
  function foldByKey(event: KeyboardEvent<HTMLDivElement>) {
    if (!fold || event.defaultPrevented) return
    if (event.altKey || event.metaKey || event.ctrlKey || event.shiftKey) {
      return
    }
    const target = event.target as HTMLElement
    if (!target.closest("[data-row-gutter],[data-row-open]")) return
    const rtl = document.dir === "rtl"
    const forward = rtl ? "ArrowLeft" : "ArrowRight"
    const back = rtl ? "ArrowRight" : "ArrowLeft"
    if (event.key === forward && !fold.open) {
      event.preventDefault()
      unfold(true)
    } else if (event.key === back && fold.open) {
      event.preventDefault()
      unfold(false)
    }
  }

  return (
    <div
      {...attributes}
      role="row"
      data-row={id}
      aria-level={nested ? depth + 1 : undefined}
      aria-expanded={fold ? fold.open : undefined}
      aria-rowindex={rowIndex}
      aria-selected={nested ? selected : undefined}
      aria-current={peeked || undefined}
      onKeyDown={foldByKey}
      className="group/row relative flex"
      style={
        {
          "--name-start": `${nameStart(depth)}px`,
          "--fold-start": `${foldStart(depth)}px`,
        } as CSSProperties
      }
    >
      {/* The start gutter: drag handle, then the tick box, as in Notion. */}
      <div
        role="cell"
        data-row-gutter=""
        className={cn(
          gutter,
          // 8px between the handle and the tick box keeps each one's 24px
          // press space clear of the other.
          "relative z-10 flex items-center justify-end gap-2 pe-1.5"
        )}
      >
        {number !== undefined ? (
          <span
            data-slot="row-number"
            className={cn(
              "pointer-events-none absolute start-0.5 w-6 text-center text-xs text-muted-foreground tabular-nums",
              // The drag handle takes the number's place on hover.
              canMove &&
                "transition-opacity duration-(--duration-instant) group-hover/row:opacity-0 pointer-coarse:hidden"
            )}
          >
            {number}
          </span>
        ) : null}
        {canMove ? (
          <DatabaseRowHandle
            aria-label={`Move ${name}. Drag, or use the arrow keys.`}
            held={held}
            onPointerDown={(event) => actions.pressHandle(event, id)}
            onKeyDown={(event) => {
              const step =
                event.key === "ArrowUp" ? -1 : event.key === "ArrowDown" ? 1 : 0
              if (step && actions.moveBy(id, step)) event.preventDefault()
            }}
          />
        ) : null}
        {selectable ? (
          <DatabaseRowCheckbox
            aria-label={`Select ${name}`}
            checked={selected}
            reveal={anySelected}
            // Shift-ticking a range must not also select the text between.
            onMouseDown={(event) => {
              if (event.shiftKey) event.preventDefault()
            }}
            onCheckedChange={(_checked, details) =>
              actions.toggle(
                id,
                details.event instanceof MouseEvent && details.event.shiftKey
              )
            }
          />
        ) : null}
      </div>

      <div
        // With the peek open, pressing another row's cells shows that row
        // instead. The drag handle is outside, so a drag never switches it,
        // and a press on Open is left to Open, so the row opens once.
        onPointerDown={(event) => {
          if (
            !onOpen ||
            !peekOpen ||
            peeked ||
            event.button !== 0 ||
            (event.target as HTMLElement).closest("[data-row-open]")
          ) {
            return
          }
          onOpen()
        }}
        className={cn(
          "flex flex-1",
          peeked ? "bg-accent" : selected ? "bg-info/8" : "bg-background",
          muted && "text-muted-foreground"
        )}
      >
        {/* The title: the page's name cell, and Notion's Open. */}
        <div
          role="rowheader"
          data-cell-col={titleColumn.id}
          className={cn(
            CELL,
            "relative flex items-center",
            title.frozen && "md:bg-background",
            frozenClass(title, "z-10"),
            title.frozen && tint
          )}
          style={
            {
              "--cell-w": `${title.width}px`,
              // Used only where the cell is sticky (frozen, wide screens).
              "--frozen-start": `${title.start}px`,
            } as CSSProperties
          }
        >
          {fold ? (
            <DatabaseFoldButton
              open={fold.open}
              count={fold.count}
              name={name}
              noun={fold.noun}
              onToggle={unfold}
            />
          ) : null}
          <div
            className={cn(
              "flex min-w-0 flex-1",
              // Room for the fold button, one step further in per level.
              nested && "ps-(--name-start)",
              // Room for Open, so it never covers the name; phones show its
              // icon alone, so a nested row keeps room for its name.
              !peeked &&
                onOpen &&
                "max-md:group-hover/row:pe-9 md:group-hover/row:pe-16 max-md:pointer-coarse:pe-9 md:pointer-coarse:pe-16"
            )}
          >
            {titleColumn.cell(row, wrap.includes(titleColumn.id))}
          </div>
          {fold && !fold.open ? (
            <DatabaseSubRowCount
              count={fold.count}
              noun={fold.noun}
              hidden={!peeked && Boolean(onOpen)}
            />
          ) : null}
          {peeked || !onOpen ? null : (
            <DatabaseOpenButton
              data-row-open=""
              aria-label={`Open ${name}`}
              onClick={onOpen}
            />
          )}
        </div>

        {rest.map((column) => {
          const frame = frames[column.id]
          return (
            <div
              key={column.id}
              role="cell"
              data-col={column.id}
              data-cell-col={column.id}
              className={cn(
                CELL,
                "flex",
                frame.frozen && "md:bg-background",
                frozenClass(frame, "z-10"),
                frame.frozen && tint,
                heldColumn === column.id &&
                  "relative z-20 bg-background opacity-50"
              )}
              style={
                {
                  "--cell-w": `${frame.width}px`,
                  // Used only where the cell is sticky (frozen, wide screens).
                  "--frozen-start": `${frame.start}px`,
                } as CSSProperties
              }
            >
              {column.cell(row, wrap.includes(column.id))}
            </div>
          )
        })}
        <span
          aria-hidden="true"
          className="w-9 shrink-0 border-b print:hidden"
        />
        <span
          aria-hidden="true"
          className="min-w-8 flex-1 border-b print:hidden"
        />
      </div>
    </div>
  )
}
