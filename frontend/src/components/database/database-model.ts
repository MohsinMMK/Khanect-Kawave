import type { ReactNode } from "react"
import type { IconSvgElement } from "@hugeicons/react"
import type { QueryKey } from "@tanstack/react-query"

import type { BadgeProps } from "@/components/ui/badge"
import { downloadCsv } from "@/lib/csv-download"
import { buildCsv, exportFilename, type ExportColumn } from "@/lib/export-table"
import {
  averageMoney,
  compareMoney,
  formatMoney,
  moneyOf,
  sumMoney,
} from "@/lib/money"
import { shopToday } from "@/lib/shop-time"

import { DATABASE_TYPES } from "./database-types"

/*
 * The shared database model behind every register (DESIGN.md "Database
 * views"): saved views with their own layout, filters, sort, group,
 * hidden, widths, frozen and wrapped columns, plus the calculations under
 * each column. Pages describe their columns, filters and groups; the views
 * are saved on the server per person, or shared with the shop (see
 * `useDatabaseViews`).
 */

export type DatabaseLayout = "table" | "list" | "board" | "gallery"

export const LAYOUT_LABEL: Record<DatabaseLayout, string> = {
  table: "Table",
  list: "List",
  board: "Board",
  gallery: "Gallery",
}

export type DatabaseCalc =
  | "none"
  | "count"
  | "empty"
  | "filled"
  | "sum"
  | "average"
  | "min"
  | "max"

export const CALC_LABEL: Record<DatabaseCalc, string> = {
  none: "None",
  count: "Count all",
  empty: "Count empty",
  filled: "Count not empty",
  sum: "Sum",
  average: "Average",
  min: "Lowest",
  max: "Highest",
}

export const CALC_SHORT: Record<DatabaseCalc, string> = {
  none: "",
  count: "Count",
  empty: "Empty",
  filled: "Not empty",
  sum: "Sum",
  average: "Average",
  min: "Lowest",
  max: "Highest",
}

export type SortDirection = "asc" | "desc"
export type DatabaseSort = { column: string; dir: SortDirection }

/**
 * What a column holds, like a Notion property type: it decides how the
 * column sorts, which filter rules it offers and how a bare value reads
 * (`database-types.ts`). Unset, `columnType` infers it from the flags.
 */
export type DatabaseColumnType =
  | "text"
  | "number"
  | "money"
  | "quantity"
  | "date"
  | "select"
  | "tags"
  | "status"
  | "checkbox"
  | "phone"
  | "email"
  | "url"
  | "identifier"
  | "relation"

/** A rule's value: text, a figure, a date, a day count or chosen options. */
export type DatabaseRuleValue = string | number | readonly string[] | null

/**
 * One filter rule of a view, like Notion's "Price is greater than 100".
 * Every rule without `or` must hold; when some rules have `or`, at least
 * one of those must hold too (one simple Or group).
 */
export type DatabaseRule = {
  id: string
  /** The column id. */
  column: string
  /** An operator its type offers (`DATABASE_TYPES[type].operators`). */
  op: string
  value?: DatabaseRuleValue
  /** In the Or group. */
  or?: boolean
}

export type DatabaseTone = NonNullable<BadgeProps["variant"]>

/**
 * Extra attributes on one row of a table (`rowProps`): data attributes a
 * page or its tests find a row by, and a title. Rows keep the shared look.
 */
export type DatabaseRowProps = {
  [attribute: `data-${string}`]: string | undefined
  title?: string
}

/** One choice of a filter, a group or a select cell. */
export type DatabaseOption = {
  value: string
  label: string
  /** The chip's colour; none shows plain text. */
  tone?: DatabaseTone
  /**
   * A value a new record cannot start in, such as a stock count's "Out of
   * date": its board lane and group have no New.
   */
  noNew?: boolean
}

/** A cell's raw value, for the footer's calculations and emptiness. */
export type DatabaseValue = string | number | null | readonly string[]

export type DatabaseColumn<R> = {
  id: string
  label: string
  icon: IconSvgElement
  /** Default width in pixels. */
  width: number
  /** The name column: always first, never hidden, with the Open button. */
  title?: boolean
  /** Sums and averages apply; figures align to the end. */
  numeric?: boolean
  /**
   * The column holds amounts in the shop currency: footer figures are
   * worked exactly on decimal strings (`sumMoney`) at the shop's minor
   * units and read through `formatMoney`, never as floats. Implies
   * `numeric`; `format` is not used for its footer.
   */
  money?: boolean
  /**
   * The footer offers no Sum or Average: the figures do not add up to
   * anything true, such as payments in and out side by side.
   */
  noSum?: boolean
  /**
   * The rows whose figure enters Sum, Average, Lowest and Highest; others,
   * such as cancelled records, stay out. Counts still count every row.
   */
  inCalc?: (row: R) => boolean
  /**
   * The column cannot be hidden or renamed in a view, and downloads always
   * use its own label: accounting figures (Debit, Credit, report amounts)
   * and the only field where a draft line's required data is entered.
   */
  locked?: boolean
  /** How a plain numeric footer figure reads, such as a count. */
  format?: (value: number) => string
  value: (row: R) => DatabaseValue
  /** The cell, editable or not. `wrapped` is the view's Wrap text. */
  cell: (row: R, wrapped: boolean) => ReactNode
  /** Offered in Sort and the header menu. */
  sortable?: boolean
  /** The filter this column's header menu offers. */
  filter?: string
  /** The grouping this column's header menu offers. */
  group?: string
  /** Shown on hover over the header. */
  hint?: string
  /**
   * The values only show for this person, such as a property the owner
   * made view only for their role: a lock by the name, this its reason.
   */
  valueLock?: string
  /**
   * How the value reads on a card or a list row (read only); defaults to
   * the value as text.
   */
  preview?: (row: R) => ReactNode
  /**
   * A property the shop added itself: its header menu and its row on a
   * record offer Edit property, a panel in the menu's place.
   */
  edit?: DatabaseEdit
  /**
   * A property the shop added itself: the types it may change to, offered
   * as Change type beside Edit property, like Notion's.
   */
  retype?: DatabaseRetype
  /**
   * A built-in column the shop may turn into a property of its own, of
   * any type (Change type): the record kind and the server's name for the
   * field (docs/api.md "Custom properties", from-field). The field itself
   * stays as it is (`recordKindColumns`, database-kinds.ts).
   */
  copy?: { kind: string; field: string }
  /**
   * Why a built-in column's type can't change. Change type shows disabled
   * with a small lock that gives this reason on hover (database-kinds.ts).
   */
  typeLock?: string
  /** The shared property type the column was built from (`propertyColumn`). */
  propertyType?: string
  /**
   * Renames the property itself, for every view and record, instead of
   * giving this view's column a name of its own.
   */
  rename?: (name: string) => void
  /**
   * What the column holds, for typed sort and filter rules. Unset, a
   * `money` column is money, a `numeric` one a number and others text.
   */
  type?: DatabaseColumnType
  /**
   * The choices of a select, status or tags column, in their order: the
   * filter rule offers them and sorting follows their order.
   */
  options?: readonly DatabaseOption[]
  /**
   * Orders two rows whose values are not blank, ascending, instead of the
   * type's own comparison of `value`. The engine keeps blanks last and
   * turns the order round for a descending key.
   */
  compare?: (a: R, b: R) => number
  /**
   * Whether a row's value counts as empty for sorting (it sorts last), when
   * the type's own test of `value` does not fit a custom `compare`.
   */
  blank?: (row: R) => boolean
  /**
   * The value filter rules and search read, when it differs from `value`,
   * such as a relation's linked labels as a list.
   */
  filterValue?: (row: R) => DatabaseValue
  /**
   * A server-paged register applies this column's filter rules and sort on
   * the server. Without it, rules on the column only narrow the loaded
   * rows and the toolbar says so. Ignored for registers holding every row.
   */
  serverFilter?: boolean
  /**
   * False when a server-paged register's server cannot order by this
   * column: as the first sort key, the loaded rows are sorted in the
   * browser and the toolbar says so. Unset, the server sorts by it.
   */
  serverSort?: boolean
  /** Offers no filter rule, such as a column of actions. */
  noRules?: boolean
}

/** Something a menu offers, such as "New property". */
export type DatabaseAction = { label: string; onSelect: () => void }

/**
 * An action that opens a panel where its menu was, instead of a dialog:
 * New property's type list, say.
 */
export type DatabasePanelAction = {
  label: string
  /** `onBack` returns to the menu the panel opened from. */
  panel: (props: { onClose: () => void; onBack?: () => void }) => ReactNode
}

/** A menu's add action: one that runs, or one that opens a panel. */
export type DatabaseAddAction = DatabaseAction | DatabasePanelAction

/** Whether an add action opens a panel in its menu's place. */
export function isPanelAction(
  action: DatabaseAddAction
): action is DatabasePanelAction {
  return "panel" in action
}

/**
 * Where Edit property starts: a type chosen from Change type, with what it
 * would clear when that was asked already. Empty opens the property.
 */
export type DatabaseEditStart = {
  type?: string
  check?: { values: number; unfit: number; examples: readonly string[] }
}

/** Edit property: the panel that takes the menu's place. */
export type DatabaseEdit = {
  label: string
  panel: (props: {
    start?: DatabaseEditStart
    onClose: () => void
    /** Back to the menu the panel opened from. */
    onBack?: () => void
    /**
     * Puts column `to` in `from`'s place in every view (`ids`, the page's
     * columns in order): a built-in column whose type changed becomes a
     * property of the shop's own.
     */
    onReplace?: (from: string, to: string, ids: readonly string[]) => void
  }) => ReactNode
}

/**
 * The types a column may change to; choosing one asks the owner of it. A
 * change that needs more (what it would clear, a linked record's kind)
 * answers where Edit property should start.
 */
export type DatabaseRetype = {
  current: string
  options: readonly {
    value: string
    label: string
    icon: IconSvgElement
    /** The group it is listed under, such as "Basic". */
    group?: string
  }[]
  onSelect: (value: string) => void | Promise<DatabaseEditStart | void>
}

/** Change type's options in their groups, in the order they first come. */
export function retypeGroups(options: DatabaseRetype["options"]) {
  const groups: {
    group?: string
    options: DatabaseRetype["options"][number][]
  }[] = []
  for (const option of options) {
    const last = groups.at(-1)
    if (last && last.group === option.group) last.options.push(option)
    else groups.push({ group: option.group, options: [option] })
  }
  return groups
}

export type DatabaseFilter = {
  id: string
  label: string
  icon: IconSvgElement
  options: readonly DatabaseOption[]
  /** Any of several choices; otherwise exactly one. */
  multiple?: boolean
  /** The single-choice "any" label. */
  anyLabel?: string
}

export type DatabaseGroup<R> = {
  id: string
  label: string
  icon: IconSvgElement
  /** Every value in order; "" is the empty value ("No group"). */
  options: readonly DatabaseOption[]
  of: (row: R) => string
  /**
   * Moving a card to another column sets the value; without it the board
   * locks (the value comes from elsewhere) and `locked` says why.
   */
  move?: (row: R, to: string) => Promise<unknown> | void
  locked?: string
}

export type DatabaseView = {
  id: string
  name: string
  layout: DatabaseLayout
  /** Filter id to chosen values; one value for a single-choice filter. */
  filters: Record<string, string[]>
  /**
   * The first sort key. Kept for every reader of a single sort; `sorts`
   * holds the full list when there is more than one (see `viewSorts`).
   */
  sort: DatabaseSort | null
  /**
   * Every sort key in order, the first equal to `sort`. Older saved views
   * have none; `viewSorts` then reads `sort` as a one-item list.
   */
  sorts?: DatabaseSort[]
  /** Typed filter rules (`DatabaseRule`); unset means none. */
  rules?: DatabaseRule[]
  group: string | null
  hidden: string[]
  /**
   * Columns that start hidden (`startsHidden`, the Created and Edited
   * stamps) this view shows. Older saved views have none.
   */
  shown?: string[]
  calcs: Record<string, DatabaseCalc>
  collapsed: string[]
  widths: Record<string, number>
  frozen: string | null
  wrap: string[]
  order: string[]
  labels: Record<string, string>
  /**
   * The rows' own order, as dragging leaves it (row ids). It applies while
   * nothing sorts the view; rows it does not name follow in loaded order.
   */
  rows: string[]
  /**
   * Sub-items: rows unfold to their children (`DatabaseTree`) or their
   * inner area (`DatabaseRowDetail`). Unset means on; the view settings
   * show the switch only on pages that declare a tree or a detail. Off
   * shows the top rows flat, with no fold buttons.
   */
  subItems?: boolean
  /**
   * The owner shares this view with the shop: everyone sees it after
   * their own views and only the owner changes it. Set from where the
   * view was read, never saved inside it.
   */
  shared?: boolean
  /**
   * The register's shape is fixed, as an accounting statement's is: it
   * reads the same for everyone and in downloads. Only widths, wrap,
   * freezing and the footer's calculations change; layout, grouping,
   * sorting, column order, hiding and names stay as the page set them.
   * The page sets it on the view it hands the table, never saved inside it.
   */
  shape?: "fixed"
}

export const MIN_COLUMN_WIDTH = 80
export const MAX_COLUMN_WIDTH = 600

/** A view with only what differs from the blank one. */
export function makeView(
  view: Pick<DatabaseView, "id" | "name" | "layout"> & Partial<DatabaseView>
): DatabaseView {
  return {
    filters: {},
    sort: null,
    group: null,
    hidden: [],
    calcs: {},
    collapsed: [],
    widths: {},
    frozen: null,
    wrap: [],
    order: [],
    labels: {},
    rows: [],
    ...view,
  }
}

/**
 * The view's sort keys in order. `sort` stays the first key for older
 * readers: a `sorts` list that disagrees with it (changed by code that only
 * knows `sort`) gives way to `sort` alone.
 */
export function viewSorts(
  view: Pick<DatabaseView, "sort" | "sorts">
): DatabaseSort[] {
  const first = view.sort
  if (!first) return []
  const sorts = view.sorts
  if (
    sorts?.length &&
    sorts[0].column === first.column &&
    sorts[0].dir === first.dir
  ) {
    return sorts
  }
  return [first]
}

/**
 * The view's shape is the page's (`shape: "fixed"`): the shared table,
 * toolbar and column menu offer only widths, wrap, freezing, calculations
 * and collapsing, never layout, rules, sort, group, hide, rename, column
 * order or the view's own add, duplicate, rename, share and remove.
 */
export function fixedShape(view: Pick<DatabaseView, "shape">): boolean {
  return view.shape === "fixed"
}

/** The view's filter rules; none for older saved views. */
export function viewRules(view: Pick<DatabaseView, "rules">): DatabaseRule[] {
  return view.rules ?? []
}

/**
 * The patch that sets a view's sort keys: `sort` follows the first, so
 * readers of the single sort keep working.
 */
export function sortsPatch(
  sorts: readonly DatabaseSort[]
): Pick<DatabaseView, "sort" | "sorts"> {
  return { sort: sorts[0] ?? null, sorts: [...sorts] }
}

/**
 * A view with a change laid over it, keeping `sort` and `sorts` in step:
 * new `sorts` set `sort` to their first; a lone `sort` (from code that
 * knows only one key) replaces the whole list. Empty lists are dropped, so
 * a view without sort keys or rules saves as an older view did.
 */
export function patchView(
  view: DatabaseView,
  patch: Partial<DatabaseView>
): DatabaseView {
  const next: DatabaseView = { ...view, ...patch }
  if ("sorts" in patch) {
    const sorts = patch.sorts ?? []
    next.sort = sorts[0] ?? null
    if (sorts.length > 1) next.sorts = [...sorts]
    else delete next.sorts
  } else if ("sort" in patch) {
    delete next.sorts
  }
  if ("rules" in patch && !patch.rules?.length) delete next.rules
  return next
}

/**
 * The column's type: its own, or inferred from `money` and `numeric`.
 */
export function columnType(
  column: Pick<DatabaseColumn<unknown>, "type" | "money" | "numeric">
): DatabaseColumnType {
  if (column.type) return column.type
  if (column.money) return "money"
  if (column.numeric) return "number"
  return "text"
}

/**
 * The rows in the view's own order (`view.rows`) while nothing sorts it;
 * rows it does not name, such as new ones or a later page, keep their
 * loaded order after the named ones.
 */
export function viewRows<R>(
  rows: readonly R[],
  rowId: (row: R) => string,
  view: DatabaseView
): readonly R[] {
  if (view.sort || !view.rows.length) return rows
  const place = new Map(view.rows.map((id, index) => [id, index]))
  return rows
    .map((row, index) => ({ row, index, place: place.get(rowId(row)) }))
    .sort(
      (a, b) =>
        (a.place ?? view.rows.length + a.index) -
        (b.place ?? view.rows.length + b.index)
    )
    .map(({ row }) => row)
}

/**
 * The view's columns as shown: its own names and widths, in its order,
 * the title first, hidden ones left out.
 */
/** The name a column shows in a view: its own when locked or not renamed. */
export function columnLabel(
  column: Pick<DatabaseColumn<unknown>, "id" | "label" | "locked">,
  view: Pick<DatabaseView, "labels">
): string {
  return (!column.locked && view.labels[column.id]) || column.label
}

/**
 * The ids of the columns every view starts without until it shows them:
 * who made and last changed a record, and when (`stampColumns`), and the
 * links the record's own data keeps (`systemLinkColumns`).
 */
export const STAMP_COLUMN_PREFIX = "stamp-"
export const SYSTEM_LINK_COLUMN_PREFIX = "system-"

/** Whether a column stays out of a view until the view shows it. */
export function startsHidden(columnId: string): boolean {
  return (
    columnId.startsWith(STAMP_COLUMN_PREFIX) ||
    columnId.startsWith(SYSTEM_LINK_COLUMN_PREFIX)
  )
}

/** Whether a view hides a column; the title and locked columns never hide. */
export function columnHidden(
  column: Pick<DatabaseColumn<unknown>, "id" | "title" | "locked">,
  view: Pick<DatabaseView, "hidden" | "shown">
): boolean {
  if (column.title || column.locked) return false
  return startsHidden(column.id)
    ? !(view.shown ?? []).includes(column.id)
    : view.hidden.includes(column.id)
}

export function viewColumns<R>(
  columns: readonly DatabaseColumn<R>[],
  view: DatabaseView
): DatabaseColumn<R>[] {
  const all = columns.map((column) => ({
    ...column,
    label: columnLabel(column, view),
    width: view.widths[column.id] ?? column.width,
  }))
  // Ranks worked out once: the view's order first, then the page's.
  const ranks = new Map<string, number>()
  for (const [place, id] of view.order.entries())
    if (!ranks.has(id)) ranks.set(id, place)
  const rank = new Map(
    all.map((column, place) => [
      column,
      column.title ? -1 : (ranks.get(column.id) ?? view.order.length + place),
    ])
  )
  return all
    .filter((column) => !columnHidden(column, view))
    .sort((a, b) => (rank.get(a) ?? 0) - (rank.get(b) ?? 0))
}

export function calcsFor(column: {
  numeric?: boolean
  money?: boolean
  noSum?: boolean
}): DatabaseCalc[] {
  if (!column.numeric && !column.money) {
    return ["none", "count", "empty", "filled"]
  }
  return column.noSum
    ? ["none", "count", "empty", "filled", "min", "max"]
    : ["none", "count", "empty", "filled", "sum", "average", "min", "max"]
}

function isEmpty(value: DatabaseValue) {
  return (
    value === null ||
    value === "" ||
    (Array.isArray(value) && value.length === 0)
  )
}

/**
 * A footer figure: a count or plain number, or for a money column an
 * exact amount string at the shop's minor units.
 */
export type DatabaseFigure = number | string | null

/** Sum, Average, Lowest or Highest of a money column, worked exactly. */
function moneyFigure(
  values: readonly DatabaseValue[],
  calc: "sum" | "average" | "min" | "max"
): string | null {
  const amounts = values
    .map((value) =>
      Array.isArray(value) ? null : moneyOf(value as string | number | null)
    )
    .filter((amount): amount is string => amount !== null)
  if (!amounts.length) return null
  if (calc === "sum") return sumMoney(amounts)
  if (calc === "average") return averageMoney(amounts)
  const sign = calc === "min" ? -1 : 1
  return amounts.reduce((best, amount) =>
    sign * compareMoney(amount, best) > 0 ? amount : best
  )
}

export function calculate<R>(
  rows: readonly R[],
  column: DatabaseColumn<R>,
  calc: DatabaseCalc
): DatabaseFigure {
  if (calc === "none") return null
  if (calc === "count") return rows.length
  const values = rows.map((row) => column.value(row))
  if (calc === "empty") return values.filter(isEmpty).length
  if (calc === "filled") return values.filter((v) => !isEmpty(v)).length
  if (!calcsFor(column).includes(calc)) return null
  const figures = column.inCalc
    ? rows.filter(column.inCalc).map((row) => column.value(row))
    : values
  if (column.money) return moneyFigure(figures, calc)
  const numbers = figures
    .map((value) => (typeof value === "string" ? Number(value) : value))
    .filter(
      (value): value is number =>
        typeof value === "number" && Number.isFinite(value)
    )
  if (!numbers.length) return null
  if (calc === "sum") return numbers.reduce((a, b) => a + b, 0)
  if (calc === "average")
    return numbers.reduce((a, b) => a + b, 0) / numbers.length
  return calc === "min" ? Math.min(...numbers) : Math.max(...numbers)
}

/** A plain number: thousands separators, float noise rounded away. */
function formatPlain(value: number, calc: DatabaseCalc): string {
  return value.toLocaleString("en", {
    maximumFractionDigits: calc === "average" ? 2 : 4,
  })
}

export function formatCalc<R>(
  column: DatabaseColumn<R>,
  calc: DatabaseCalc,
  value: DatabaseFigure
): string {
  if (value === null) return "—"
  if (calc === "count" || calc === "empty" || calc === "filled") {
    return String(value)
  }
  // Money was worked exactly as a decimal string at the shop's units.
  if (typeof value === "string") return formatMoney(value)
  if (column.format) return column.format(value)
  return formatPlain(value, calc)
}

/**
 * The footer's label for a figure: a Sum or Average over a table that
 * does not hold every row says so, so a partial total never reads as the
 * total.
 */
export function calcLabel(calc: DatabaseCalc, partial: boolean): string {
  if (!partial || (calc !== "sum" && calc !== "average")) {
    return CALC_LABEL[calc]
  }
  return `${CALC_LABEL[calc]} of loaded rows`
}

export function calcShort(calc: DatabaseCalc, partial: boolean): string {
  if (!partial || (calc !== "sum" && calc !== "average")) {
    return CALC_SHORT[calc]
  }
  return `${CALC_SHORT[calc]} (loaded)`
}

/** "Name", or "Name 2", "Name 3"… when taken. */
export function freeName(views: readonly DatabaseView[], base: string) {
  const taken = new Set(views.map((view) => view.name))
  if (!taken.has(base)) return base
  let n = 2
  while (taken.has(`${base} ${n}`)) n += 1
  return `${base} ${n}`
}

/** The rows split by a grouping, in its option order, empty groups left out. */
export function groupRows<R>(
  rows: readonly R[],
  group: DatabaseGroup<R>
): { option: DatabaseOption; rows: R[] }[] {
  return group.options
    .map((option) => ({
      option,
      rows: rows.filter((row) => group.of(row) === option.value),
    }))
    .filter((section) => section.rows.length > 0)
}

/** The key a folded group is saved under. */
export function collapseKey(value: string) {
  return value || "∅"
}

/** "Balance: Overdue, Owes" — what a rule chip says. */
export function filterSummary(
  filter: DatabaseFilter,
  chosen: readonly string[]
) {
  const names = filter.options
    .filter((option) => chosen.includes(option.value))
    .map((option) => option.label)
  return names.join(", ")
}

/** A column's value as a card or list row shows it; null when empty. */
export function previewOf<R>(column: DatabaseColumn<R>, row: R): ReactNode {
  if (column.preview) return column.preview(row)
  const value = column.value(row)
  if (isEmpty(value)) return null
  return Array.isArray(value) ? value.join(", ") : String(value)
}

/** The values a board shows: every option, the empty one only when used. */
export function boardOptions<R>(group: DatabaseGroup<R>, rows: readonly R[]) {
  return group.options.filter(
    (option) => option.value !== "" || rows.some((row) => group.of(row) === "")
  )
}

// ---------------------------------------------------------------------------
// Nesting (13 Nov 2026 owner decision): a row unfolds to the rows that are
// its real children in the data, such as a brand to its products and a
// product to its items, to any depth. Children may be in memory already or
// load page by page when the row first opens. A row may instead open to an
// inner area that is not more rows of the same kind (`DatabaseRowDetail`),
// such as an invoice's lines. A view's Sub-items switch (`subItems`) turns
// both off. Contract text: `.local/db-tree-contract`.

/** One "New model" line at the end of an unfolded row's children. */
export type DatabaseAddLine = {
  label: string
  onSelect: () => void
}

/** One page of a lazily loaded branch. */
export type DatabaseChildrenPage<R> = {
  rows: readonly R[]
  /** The cursor for the next page; null when this was the last. */
  next: string | null
  /** Every child the row has, when the server knows it. */
  total?: number
}

/** How many children a lazy branch should ask for at a time. */
export const DATABASE_BRANCH_PAGE_SIZE = 50

/**
 * What one row holds. Asked per row, so a tree can be any depth and its
 * levels can differ (a brand holds products, a product holds items).
 * Children are rows of the same type `R` (a union row when the kinds
 * differ), so they share every cell, tick box, Open button and peek.
 */
export type DatabaseChildren<R> = {
  /** What a child is, singular and plural: ["model", "models"]. */
  noun: readonly [string, string]
  /** The children already in memory, in the order they show. */
  rows?: readonly R[]
  /**
   * Or fetched when the row is first unfolded, `DATABASE_BRANCH_PAGE_SIZE`
   * at a time, with TanStack Query (cached under `queryKey`, so folding
   * and unfolding again does not refetch while the data is fresh).
   */
  load?: {
    queryKey: QueryKey
    fetchPage: (
      cursor: string | null,
      signal?: AbortSignal
    ) => Promise<DatabaseChildrenPage<R>>
  }
  /** Shown after a folded row's name before its children load. */
  count?: number
  /** "New model" lines under the children; a level may offer two. */
  add?: readonly DatabaseAddLine[]
}

/** How a table's rows unfold to their children. */
export type DatabaseTree<R> = {
  /**
   * The row's children; null when this row cannot hold rows, so it gets
   * no fold button. `level` is 0 for a top row, 1 for its children, and so
   * on. Row ids (`rowId`) must be unique across every level: pages prefix
   * them by kind ("product:12", "item:40").
   */
  childrenOf: (row: R, level: number) => DatabaseChildren<R> | null
}

/**
 * A row that opens to something that is not more rows of the same kind,
 * such as an invoice's lines: a full-width inner area under the row. A row
 * that has children (`DatabaseTree`) does not also open to a detail.
 */
export type DatabaseRowDetail<R> = {
  /** What the inner area lists, singular and plural: ["line", "lines"]. */
  noun: readonly [string, string]
  /** Which rows open; every row by default. */
  has?: (row: R) => boolean
  /** Shown after a folded row's name, when known. */
  count?: (row: R) => number | undefined
  /**
   * Mounted only while the row is open; it fetches its own data (pages put
   * a `DatabaseInlineTable` here).
   */
  render: (row: R) => ReactNode
}

/** A row as the table shows it: a top row, or a child at some depth. */
export type DatabaseShownRow<R> = {
  row: R
  id: string
  /** 0 for a top row, 1 for its children, 2 for theirs, and so on. */
  depth: number
  /** The parent's id, for a child. */
  parentId: string | null
}

/** A lazily loaded branch as the table holds it (see `useDatabaseBranches`). */
export type DatabaseBranchState<R> = {
  status: "pending" | "error" | "success"
  rows: readonly R[]
  total?: number
  hasMore: boolean
  loadingMore: boolean
}

/**
 * The rows in the order the table shows them, each unfolded row followed
 * by its children, to any depth. Selection, ranges and the selection's
 * Download walk this list, so a ticked child downloads like any other row.
 * `branch` gives a lazy branch's loaded rows (none until it loads).
 */
export function shownRows<R>(
  rows: readonly R[],
  rowId: (row: R) => string,
  tree: DatabaseTree<R> | undefined,
  unfolded: readonly string[],
  branch?: (id: string) => DatabaseBranchState<R> | undefined
): DatabaseShownRow<R>[] {
  const open = new Set(unfolded)
  const out: DatabaseShownRow<R>[] = []
  // A row met twice (bad data) is shown once and never opened again.
  const walked = new Set<string>()
  const walk = (
    level: readonly R[],
    depth: number,
    parentId: string | null
  ) => {
    for (const row of level) {
      const id = rowId(row)
      out.push({ row, id, depth, parentId })
      if (walked.has(id)) continue
      walked.add(id)
      if (!tree || !open.has(id)) continue
      const children = tree.childrenOf(row, depth)
      if (!children) continue
      walk(childRowsOf(children, id, branch), depth + 1, id)
    }
  }
  walk(rows, 0, null)
  return out
}

/** A branch's rows as far as they are known: in memory, or loaded so far. */
export function childRowsOf<R>(
  children: DatabaseChildren<R>,
  id: string,
  branch?: (id: string) => DatabaseBranchState<R> | undefined
): readonly R[] {
  if (children.rows) return children.rows
  return branch?.(id)?.rows ?? []
}

/**
 * The columns a download writes: the view's, by their shown names. Select,
 * status and tags columns write their options' labels, not their codes.
 */
export function databaseExportColumns<R>(
  columns: readonly DatabaseColumn<R>[]
): ExportColumn<R>[] {
  return columns.map((column) => ({
    header: column.label,
    value: (row) => {
      const value = column.value(row)
      const type = columnType(column)
      if (type === "select" || type === "status" || type === "tags")
        return DATABASE_TYPES[type].display(value, column.options)
      if (value === null) return ""
      return Array.isArray(value)
        ? value.join(", ")
        : (value as string | number)
    },
  }))
}

/** The selection bar's Download: the ticked rows as a CSV file. */
export function downloadDatabaseRows<R>(
  name: string,
  columns: readonly DatabaseColumn<R>[],
  rows: readonly R[]
) {
  downloadCsv(
    exportFilename(name, shopToday(), "csv"),
    buildCsv(databaseExportColumns(columns), rows)
  )
}
