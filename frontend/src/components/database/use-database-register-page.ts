import {
  useCallback,
  useDeferredValue,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
  type ComponentType,
  type ReactNode,
  type Ref,
} from "react"
import { useQueryClient, type QueryKey } from "@tanstack/react-query"
import type { IconSvgElement } from "@hugeicons/react"

import { useNavMemory } from "@/components/nav-memory"
import { useNavPinActions } from "@/components/nav-pin-actions"
import { useInPlaceRecordPage } from "@/components/record-page-model"
import {
  useSheetLayout,
  type SheetLayoutChoice,
} from "@/components/record-sheet-model"
import type {
  WorkspaceToolbarChip,
  WorkspaceToolbarMoreAction,
  WorkspaceToolbarPrimaryAction,
  WorkspaceToolbarProps,
} from "@/components/workspace-toolbar"
import { useRegisterDownload } from "@/hooks/use-register-download"
import {
  collectPages,
  collectRegisterRows,
  type CollectedRows,
  type ExportColumn,
} from "@/lib/export-table"
import { useT, type MessageKey } from "@/lib/i18n/i18n"
import { optionalSearchText, SAVED_VIEW_PARAM } from "@/lib/route-search"
import { toast } from "@/lib/toast"
import { useUrlSearchText } from "@/lib/use-url-search-text"

import {
  applyViewRules,
  clientSortKeys,
  clientViewRows,
  sortViewRows,
  splitRules,
} from "./database-engine"
import type { DatabaseFace } from "./database-layouts"
import type { DatabaseStatusTabs } from "./database-status-tabs"
import type { DatabaseTotals } from "./database-table"
import {
  databaseExportColumns,
  viewColumns,
  viewRows,
  viewRules,
  viewSorts,
  type DatabaseAddAction,
  type DatabaseColumn,
  type DatabaseFilter,
  type DatabaseGroup,
  type DatabaseLayout,
  type DatabaseOption,
  type DatabaseRowDetail,
  type DatabaseRule,
  type DatabaseTree,
  type DatabaseView,
} from "./database-model"
import {
  useDatabaseCursorPages,
  useDatabasePages,
  type DatabaseCursorPage,
  type DatabasePage,
} from "./use-database-pages"
import { useDatabaseViews, type DatabaseViews } from "./use-database-views"
import { loadCustomExportValues } from "./database-custom-properties"
import { browserOnly } from "./database-views-store"
import {
  useRegisterPathname,
  viewPinHref,
  viewPinLabel,
  type DatabaseViewPin,
} from "./database-view-pin"
import type { DatabaseRegisterProperties } from "./database-register-properties"

/*
 * The state behind `DatabaseRegisterPage` (see that file for the contract):
 * saved views, the URL search, the rows, the download, the open record and
 * New. Pages use the component; the hook is exported for a page that must
 * lay its register out differently.
 */

/** Rows a register pages from the server, in offset pages. */
export type DatabaseServerSource<R, Q> = {
  kind: "paged"
  /** The server query of a view and the settled search text. */
  queryOf: (view: DatabaseView, search: string) => Q
  /**
   * The cache key of one query at one page size. Keep it under the key the
   * record's saves already refresh (such as `keys.parties`).
   */
  queryKey: (query: Q, limit: number) => QueryKey
  fetchPage: (
    query: Q,
    offset: number,
    limit: number,
    signal?: AbortSignal
  ) => Promise<DatabasePage<R>>
  /** Rows per Load more; 50. */
  pageSize?: number
  /**
   * Board lanes that load their own pages, so each counts all its records:
   * per group id, a lane's query for an option, or null to leave the lane
   * out (the view's filter excludes it). A board by another group splits
   * the loaded rows.
   */
  lanes?: Partial<
    Record<string, (query: Q, option: DatabaseOption) => Q | null>
  >
  /** Rows per lane page; 25. */
  lanePageSize?: number
  /** False holds the first load (a register switch that is not shown). */
  enabled?: boolean
  /** An empty lane's words: "Nothing unpaid"; `No <rows>` by default. */
  laneEmpty?: (option: DatabaseOption) => string
  /**
   * Whether the server can apply one working rule on a `serverFilter`
   * column; every such rule by default. A rule it cannot take narrows only
   * the loaded rows (with the whole Or group when the rule is in it), and
   * the toolbar says so.
   */
  serverTakes?: (rule: DatabaseRule) => boolean
}

/**
 * Rows a register pages from the server by cursor (Reports, Stock history,
 * the Console's Activity log): the same contract as a `paged` source, with
 * `next` in place of an offset. A page may carry `total` and, on the first
 * page, `meta` the empty words read (`empty.words({ meta })`).
 */
export type DatabaseCursorSource<R, Q> = Omit<
  DatabaseServerSource<R, Q>,
  "kind" | "fetchPage"
> & {
  kind: "cursor"
  fetchPage: (
    query: Q,
    cursor: string | null,
    limit: number,
    signal?: AbortSignal
  ) => Promise<DatabaseCursorPage<R>>
  /** False shows a failed read at once (an ended Console session). */
  retry?: boolean
}

/** A register whose whole list is loaded once and narrowed on the client. */
export type DatabaseClientSource<R> = {
  kind: "client"
  /** Every row; undefined until the first load answers. */
  rows: readonly R[] | undefined
  /** The query that loads them, for loading, failure and retry. */
  status: {
    isPending: boolean
    isError: boolean
    error: unknown
    isFetching: boolean
    refetch: () => unknown
  }
  /**
   * The page's own test of a row against the view, for what the view's
   * typed rules do not hold (the toolbar's `filters` chips, a scope). The
   * register then narrows, searches and sorts with `clientViewRows`.
   */
  match?: (row: R, view: DatabaseView) => boolean
  /** The text the search reads in a row; every column's text by default. */
  searchText?: (row: R) => string
  /** Rows shown before Load more (a board shows every row); all by default. */
  pageSize?: number
  /** Dims the rows while they reload (a changed scope); off by default. */
  loading?: boolean
}

/** Where a register's rows come from. */
export type DatabaseRegisterSource<R, Q> =
  | DatabaseServerSource<R, Q>
  | DatabaseCursorSource<R, Q>
  | DatabaseClientSource<R>

/**
 * A view's columns as the register shows them (`byView`'s, or the
 * register's own), for a query that reads the view's rules by column.
 */
export type DatabaseColumnsOf<R> = (
  view: DatabaseView
) => readonly DatabaseColumn<R>[]

/**
 * The page's own Download options: a CSV the server builds, the Console's
 * shop name and row limit, a page's own way to collect every row, a hook
 * for failures. The view's columns and rows stay the shell's.
 */
export type DatabaseDownloadOptions<R, Q> = {
  /** The server's CSV of the query, up to `limit` rows. */
  serverCsv?: (
    query: Q,
    limit: number
  ) => Promise<{ text: string; truncated: boolean }>
  /** Collects the whole view another way than the source's own pages. */
  load?: (query: Q, limit: number) => Promise<CollectedRows<R>>
  shopName?: string
  limit?: number
  disabled?: boolean
  /** Return true when the page dealt with the failure (no toast). */
  onError?: (error: unknown) => boolean
}

/** What an empty view says, from the view and whether a search is typed. */
export type DatabaseEmptyWords = {
  title: string
  description?: string
  /** A search or filter hid the rows: the message offers Clear filters. */
  filtered: boolean
  /** How the first record comes about, while nothing exists yet. */
  steps?: readonly MessageKey[]
  /** Nothing yet and this person cannot add the first record. */
  readOnly?: boolean
  /** A secondary next step under the words (an outline button). */
  action?: ReactNode
}

/**
 * A request an older link carries in the URL (`view=archived`): open the
 * first saved view it matches, once, then drop it from the URL.
 */
export type DatabaseLegacyLink<S> = {
  when: (search: S) => boolean
  view?: (view: DatabaseView, search: S) => boolean
  /** A sort the link asks for (`sort=name_asc`), set on the opened view. */
  sort?: (search: S) => DatabaseView["sort"] | undefined
  /**
   * Filters the link asks for (`brands=…`), laid over the opened view's
   * own filters, or the current view's when `view` matches none.
   */
  filters?: (search: S) => Record<string, string[]>
  drop: Partial<S>
}

/** What a page's `tree` or `detail` function is told. */
export type DatabaseNestingContext = {
  /** The settled search text, trimmed ("" when nothing is searched). */
  search: string
  view: DatabaseView
}

/** What the page's record (peek, sheet or in-place page) is handed. */
export type DatabaseRecordSlot<R> = {
  /** The open record, or the one just added while the URL catches up. */
  id: string | undefined
  /** The row the register handed over, so the record shows it at once. */
  row: R | undefined
  /** New is open: show the add form. */
  adding: boolean
  sheetLayout: SheetLayoutChoice
  /** "page" while an in-place full page replaces the register. */
  presentation: "drawer" | "page"
  /** The full page's Back. */
  onBack: () => void
  /**
   * Previous and next: the view's top rows, or, for an unfolded child, the
   * children of its parent when they are in memory (just the child when
   * its branch loads by page).
   */
  ids: string[]
  onSwitch: (id: string) => void
  /** 0 for a top row, 1 for a child, and so on; undefined when unknown. */
  depth: number | undefined
  /** The open child's parent row; undefined for a top row. */
  parent: R | undefined
  onClose: () => void
  /** The add form saved this record: it becomes the record's peek. */
  onAdded: (id: string) => void
  /** The register's views, for a peek that lists the view's properties. */
  views: DatabaseViews
}

export type DatabaseRegisterRecord<R, S> = {
  /**
   * The URL key of the open record ("supplier", "trade"). Without it the
   * open record is the page's own state (`held`) or the shell's.
   */
  key?: keyof S & string
  /** The open record kept by the page (one peek across several lists). */
  held?: { id: string | null; onChange: (id: string | null) => void }
  /** Where the viewer's Drawer or Full page choice is kept. */
  layoutStorageKey: string
  /**
   * Full page: the record's own route (`open` navigates there as a new
   * step), or "in-place", shown in place of the register on its route.
   */
  fullPage: { open: (row: R) => void } | "in-place"
  render: (slot: DatabaseRecordSlot<R>) => ReactNode
  /** Saving: switching, Back and close wait until it is false. */
  locked?: boolean
  /** Asked before leaving the open record; false stays (unsaved changes). */
  confirmLeave?: () => boolean
  /**
   * The open record is not in this view: it stays open and the register
   * says so (`notShownWords`, "This count is not in this view.").
   */
  notShown?: boolean
  notShownWords?: string
}

/** What a page may ask of its register from outside (a task sheet). */
export type DatabaseRegisterHandle = {
  /** Opens a record as a row click would (layout choice, history). */
  openRecord: (id: string) => void
}

export type DatabaseRegisterNew<S> = {
  /** The viewer may add; otherwise New is left out. */
  allowed: boolean
  /** New under the rows and in each lane: "New supplier". */
  label: string
  /** A view that cannot take new records (Archived) hides New. */
  hiddenIn?: (view: DatabaseView) => boolean
  /**
   * The URL key that holds the open add form (`new=true`); without it the
   * add form is the page's own state.
   */
  key?: keyof S & string
  /** Opens the add form as its own history entry (the route's push). */
  start?: () => void
  /** False keeps New out of the board's lanes (a status board). */
  inLanes?: boolean
  /** New shows but cannot be used, with why under the toolbar. */
  disabled?: { reason: string }
  /** The toast once saved: "Supplier saved." */
  saved: string
}

export type DatabaseRegisterUrl<S> = {
  search: S
  /** Writes a change to the URL, replacing history. */
  onChange: (patch: Partial<S>) => void
  /** The same change as a new history entry (an in-place full page). */
  onPush?: (patch: Partial<S>) => void
  /** URL fields outside the view that Clear filters also resets (`item`). */
  clear?: Partial<S>
  /**
   * Pinning a view to the sidebar: the URL fields that choose this register
   * on a page that hosts several (`{ view: "expenses" }`), carried in the
   * pin's address so it opens the right one. `false` leaves Pin out, for a
   * register whose search lives in the page and cannot be opened by address.
   */
  pin?: Partial<S> | false
}

/** What words a page swaps for the shared ones. */
type DatabaseSearchWords = {
  label: string
  placeholder: string
  /** Offers the camera beside the search, where it finds an IMEI or serial. */
  scan?: boolean
  /** Told the scanned code before it is searched, to set what it is looked up as. */
  onScan?: (code: string) => void
  /** False keeps the search in the page, out of the URL. */
  inUrl?: boolean
}

type DatabaseLoadError = {
  title: string
  recovery?: string
  /** A failed Load more (the rows stay): "Could not load more rows". */
  more?: string
  /**
   * A failed reload that kept the last rows ("Could not refresh"): said
   * above the rows with Try again. Without it the rows stay silently.
   */
  kept?: string
}

/**
 * A register shown inside another page (the Till's tabs): that page's title
 * and icon, and saved views of its own.
 */
export type DatabaseRegisterPlace = {
  title: string
  icon: IconSvgElement
  views: { storageKey: string; defaults: readonly DatabaseView[] }
  /** The page's tabs, inside its `Tabs` root. */
  titleBand: { view?: ReactNode; actions?: ReactNode }
  /** The URL fields that choose it, kept by a pinned view. */
  pin: Record<string, string>
}

export type DatabaseRegisterDefinition<R, Q = unknown> = {
  /** The page title: "Suppliers" (a section's heading in `section` mode). */
  title: string
  /** A shorter title for phones ("Counts"). */
  phoneTitle?: string
  icon: IconSvgElement
  /** The More button's name: "More supplier actions". */
  moreLabel: string
  /** A row, singular and plural: ["supplier", "suppliers"]. */
  noun: readonly [string, string]
  /** The frame's label and a download's name; the title by default. */
  label?: (view: DatabaseView) => string
  /** Saved views: a versioned storage key, the defaults, a board's first group. */
  views: {
    storageKey: string
    defaults: readonly DatabaseView[]
    firstGroup?: string | null
  }
  columns: readonly DatabaseColumn<R>[]
  /**
   * "New property" in the table header's "+", when the viewer may add one;
   * several for a register of two kinds ("New brand property", "New model
   * property").
   */
  addProperty?: DatabaseAddAction | readonly DatabaseAddAction[]
  /** Column names the page words its own way, by column id ("Joined"). */
  columnLabels?: Partial<Record<string, string>>
  /**
   * A function of the view when an option shows only for some views (a
   * retired group that the view still filters by).
   */
  filters?:
    | readonly DatabaseFilter[]
    | ((view: DatabaseView) => readonly DatabaseFilter[])
  groups?:
    | readonly DatabaseGroup<R>[]
    | ((view: DatabaseView) => readonly DatabaseGroup<R>[])
  layouts?: readonly DatabaseLayout[]
  /**
   * Rows that unfold to their real children, to any depth (a brand to its
   * products, a product to its items). A function of the settled search
   * and view when a branch should show only matches: its `childrenOf` can
   * put the search in a lazy branch's query.
   */
  tree?:
    | DatabaseTree<R>
    | ((context: DatabaseNestingContext) => DatabaseTree<R>)
  /**
   * Rows that unfold to an inner area that is not more rows (an invoice's
   * lines). A function of the settled search and view, as `tree`.
   */
  detail?:
    | DatabaseRowDetail<R>
    | ((context: DatabaseNestingContext) => DatabaseRowDetail<R>)
  /**
   * Download's columns when they are not the shown ones (such as fields
   * the table leaves out); the view's shown columns by default.
   */
  exportColumns?: (view: DatabaseView) => ExportColumn<R>[]
  /** Keep it stable (a module-level function). */
  rowId: (row: R) => string
  rowLabel: (row: R) => string
  face: (row: R) => DatabaseFace
  rowMuted?: (row: R) => boolean
  /** False for a read-only report. */
  reorderable?: boolean
  /**
   * Orders a server source's loaded rows (and Download) by the view's
   * sort when the server cannot sort them; a client source sorts with
   * `clientViewRows`.
   */
  sortRows?: (rows: readonly R[], view: DatabaseView) => R[]
  /**
   * Narrows a `paged` or `cursor` source's loaded rows in the browser
   * (what the server cannot filter or search); the count then reads shown
   * of loaded, and Download narrows the same way.
   */
  narrowRows?: (rows: readonly R[], view: DatabaseView, search: string) => R[]
  search: DatabaseSearchWords
  /**
   * A function of `columnsOf` when the query reads a view's rules by its
   * columns (the shop's own properties, served per view).
   */
  source:
    | DatabaseRegisterSource<R, Q>
    | ((columnsOf: DatabaseColumnsOf<R>) => DatabaseRegisterSource<R, Q>)
  /** Download's own options (a server CSV, the Console's limit). */
  download?: DatabaseDownloadOptions<R, Q>
  empty: {
    icon: IconSvgElement
    words: (state: {
      searched: boolean
      view: DatabaseView
      /** A cursor source's first-page `meta`, once it answered. */
      meta?: unknown
      /** The view's columns (`byView`'s, or the register's own). */
      columns: readonly DatabaseColumn<R>[]
    }) => DatabaseEmptyWords
    /** What Clear filters keeps of the view's filters; all of them by default. */
    keepFilters?: (
      view: DatabaseView
    ) => Partial<Record<string, string[] | undefined>>
    /** Clear filters also resets the view's filters and sort. */
    clearRules?: boolean
  }
  /** A failed first load: its title and how to recover. */
  loadError: DatabaseLoadError
  /** Screen-reader words for the board (how to move a card). */
  boardHint?: string
  /**
   * Keeps only the rows a view holds (Invoices or Returns), so rows of the
   * view just left never show while the new view's first page loads.
   * `columns` are the register's own, before the view's (`byView`).
   */
  rowInView?: (
    row: R,
    view: DatabaseView,
    columns: readonly DatabaseColumn<R>[]
  ) => boolean
  /**
   * What changes with the view (a register switch between Invoices and
   * Returns): columns, the noun, the search and the load-error words.
   * Return stable values (memoised per view).
   */
  /** The view's own words; a register whose views are its sections may
   * also give its title and icon (the Console's shops). */
  byView?: (
    view: DatabaseView
  ) => DatabaseViewDefinition<R> & { title?: string; icon?: IconSvgElement }
  /**
   * The shop's own properties of a record kind: `DatabaseRegisterPage`
   * adds their columns, groups, board lanes and New property, and serves
   * each view's rules on them (see `database-register-properties.tsx`).
   */
  customProperties?: DatabaseRegisterProperties<R, Q>
}

/** A definition with its source resolved for the active columns. */
export type DatabaseResolvedDefinition<R, Q> = Omit<
  DatabaseRegisterDefinition<R, Q>,
  "source"
> & { source: DatabaseRegisterSource<R, Q> }

/** The parts of a definition that may follow the active view. */
export type DatabaseViewDefinition<R> = Partial<{
  columns: readonly DatabaseColumn<R>[]
  noun: readonly [string, string]
  search: DatabaseSearchWords
  loadError: DatabaseLoadError
}>

export type DatabaseRegisterPageOptions<
  R,
  Q,
  S extends { q?: string; create?: boolean },
> = {
  definition: DatabaseRegisterDefinition<R, Q>
  /** Without it the search and the open record stay in the page. */
  url?: DatabaseRegisterUrl<S>
  /** The viewer may see the register; otherwise it says what is blocked. */
  access?: { allowed: boolean; action: string }
  legacy?: readonly DatabaseLegacyLink<S>[]
  record?: DatabaseRegisterRecord<R, S>
  newRecord?: DatabaseRegisterNew<S>
  /** Rows after Download in the More menu. */
  moreActions?: readonly WorkspaceToolbarMoreAction[]
  /** Rows before Download (the page's main task, such as New sale). */
  moreLead?: readonly WorkspaceToolbarMoreAction[]
  /** Actions for ticked rows, after Download (Discard drafts). */
  selectionActions?: (rows: R[]) => ReactNode
  /**
   * Opens a row somewhere of the page's own (a draft opens its editor)
   * when the register has no `record`.
   */
  onOpenRow?: (row: R) => void
  /** Warms what a More action opens when the pointer or focus reaches More. */
  onMorePrefetch?: () => void
  /**
   * Extra title-band pieces: a register switch (`view`, a `TabsList
   * variant="toolbar"` inside the page's `Tabs`), applied-scope `chips`
   * and a `primaryAction` that is not the register's own New.
   */
  titleBand?: {
    view?: ReactNode
    chips?: readonly WorkspaceToolbarChip[]
    primaryAction?: WorkspaceToolbarPrimaryAction | null
    /**
     * Controls the band shows from the tablet breakpoint (the register
     * switch again, since the band's `view` shows on phones only).
     */
    actions?: ReactNode
    /** The band's Filter (filters the server applies, kept in the URL). */
    filters?: WorkspaceToolbarProps["filters"]
  }
  /** Controls in the database toolbar, after the view settings (Period). */
  toolbarActions?: ReactNode
  /** Between the toolbar and the rows: alerts about the page's actions. */
  notice?: ReactNode
  /** Told the rows on screen when they change (labels to look up). */
  onShownRows?: (rows: readonly R[]) => void
  /**
   * Told which records' shop values the rows need when that changes: the
   * loaded rows and the open record, or null for every record (a client
   * list, a board's lanes, rows that unfold). `DatabaseRegisterPage` sets
   * it, so the shop's properties read only those records' values.
   */
  onValueRecords?: (ids: readonly string[] | null) => void
  /** Lets the page open a record itself (after a task sheet saves). */
  handle?: Ref<DatabaseRegisterHandle>
  /**
   * One of several lists on a page: a section heading in place of the
   * title band (the page keeps the band, More and its actions).
   */
  section?: boolean
  /** Above the rows: a failed refresh that kept the last rows. */
  banner?: ReactNode
  /** In place of the rows: an ended session, a closed list. */
  state?: ReactNode
  /** Under the rows, above Load more: a total line. */
  footer?: ReactNode
  /*
   * Register summary slots (owner decision, 12 Dec 2026: Invoices and
   * Quotes). Each is off unless given, so other registers do not change.
   */
  /** The search as an open field in the title band, with ⌘F. */
  bandSearch?: boolean
  /**
   * Status tabs with counts in place of the saved view tabs; a function of
   * the open view leaves them out for views they do not fit (Returns).
   */
  statusTabs?:
    | DatabaseStatusTabs
    | ((view: DatabaseView) => DatabaseStatusTabs | undefined)
  /** Between the database toolbar and the rows: a `DatabaseFigures` strip. */
  figures?: ReactNode | ((view: DatabaseView) => ReactNode)
  /** Table views number their top rows. */
  rowNumbers?: boolean
  /**
   * Table views end with the server's totals over every record of the
   * open query, in place of the footer's calculations. A component (made
   * once, outside the page) that loads them for the query and hands them
   * to `children`; null leaves the footer as it is (loading or
   * unavailable). Not used while rules apply to the loaded rows only.
   */
  totals?: ComponentType<DatabaseTotalsSourceProps<R, Q>>
}

/** What a register's `totals` component gets. */
export type DatabaseTotalsSourceProps<R, Q> = {
  query: Q
  rows: readonly R[]
  /** Every record the query finds, when the server said. */
  total: number | undefined
  children: (totals: DatabaseTotals | null) => ReactNode
}

/** Columns renamed by a page's labels, per columns and labels. */
const labelledCache = new WeakMap<object, Map<string, unknown>>()

/**
 * The columns with a page's own names (`labelsKey`, the labels as JSON),
 * the same array each time for the same columns and labels, so the table
 * keeps its column state.
 */
function labelledColumns<R>(
  columns: readonly DatabaseColumn<R>[],
  labelsKey: string
): readonly DatabaseColumn<R>[] {
  if (!labelsKey) return columns
  let byKey = labelledCache.get(columns)
  if (!byKey) {
    byKey = new Map()
    labelledCache.set(columns, byKey)
  }
  const cached = byKey.get(labelsKey) as DatabaseColumn<R>[] | undefined
  if (cached) return cached
  const labels = JSON.parse(labelsKey) as Record<string, string | undefined>
  const renamed = columns.map((column) => {
    const label = labels[column.id]
    return label ? { ...column, label } : column
  })
  byKey.set(labelsKey, renamed)
  return renamed
}

/** A page with no URL keeps its search and open record itself. */
const NO_URL = { search: {}, onChange: () => {} }

/** One toast for a pinned view that is gone, so repeats replace each other. */
const SAVED_VIEW_GONE_TOAST = "database-view-gone"

function patchOf<S>(patch: Record<string, unknown>) {
  return patch as Partial<S>
}

/** Every hook a database register page needs, in one place. */
export function useDatabaseRegisterPage<
  R,
  Q,
  S extends { q?: string; create?: boolean },
>({
  url = NO_URL as unknown as DatabaseRegisterUrl<S>,
  access,
  legacy = [],
  record,
  newRecord,
  onOpenRow,
  onShownRows,
  onValueRecords,
  handle,
  definition: base,
}: DatabaseRegisterPageOptions<R, Q, S>) {
  const { search, onChange, onPush } = url
  const allowed = access?.allowed ?? true
  const { rowId } = base
  const source =
    typeof base.source === "function"
      ? base.source(
          (shown: DatabaseView) => base.byView?.(shown)?.columns ?? base.columns
        )
      : base.source
  // The URL writer and the route's search change identity each render.
  const latest = useRef({
    search,
    onChange,
    record,
    newRecord,
    legacy,
    onOpenRow,
    openId: undefined as string | undefined,
  })
  useEffect(() => {
    latest.current = {
      ...latest.current,
      search,
      onChange,
      record,
      newRecord,
      legacy,
      onOpenRow,
    }
  })

  const views = useDatabaseViews(
    base.views.storageKey,
    base.views.defaults,
    base.views.firstGroup ?? null
  )
  const view = views.active
  const byView = base.byView?.(view)
  const merged: DatabaseResolvedDefinition<R, Q> =
    byView || source !== base.source
      ? { ...base, ...byView, source }
      : (base as DatabaseResolvedDefinition<R, Q>)
  // A page's own column names, kept stable while the words stay.
  const columnLabels = base.columnLabels
  const labelsKey = columnLabels ? JSON.stringify(columnLabels) : ""
  const baseColumns = byView?.columns ?? base.columns
  const columns = labelledColumns(baseColumns, labelsKey)
  const definition: DatabaseResolvedDefinition<R, Q> =
    columns === baseColumns ? merged : { ...merged, columns }

  // Older links: open the view they ask for once, then drop them.
  const legacyKey = legacy
    .map((link, index) => (link.when(search) ? index : -1))
    .filter((index) => index >= 0)
    .join(",")
  const selectView = views.select
  const allViews = views.views
  const activeId = views.active.id
  const activeRef = useRef(activeId)
  useEffect(() => {
    activeRef.current = activeId
  })
  // Filters a link asks for wait until the view it opens is the active one.
  const updateView = views.update
  const pendingFilters = useRef<{
    viewId: string
    patch: Partial<DatabaseView>
  } | null>(null)
  // The URL drops a handled link a moment later; until then the views'
  // own update must not apply it again.
  const handledLegacy = useRef("")
  useEffect(() => {
    if (!legacyKey) {
      handledLegacy.current = ""
      return
    }
    if (handledLegacy.current === legacyKey) return
    handledLegacy.current = legacyKey
    const current = latest.current
    for (const index of legacyKey.split(",").map(Number)) {
      const link = current.legacy[index]
      if (!link) continue
      const match = link.view
        ? allViews.find((candidate) => link.view?.(candidate, current.search))
        : undefined
      if (match) selectView(match.id)
      const filters = link.filters?.(current.search)
      const sort = link.sort?.(current.search)
      const viewId = match?.id ?? activeRef.current
      const target = allViews.find((candidate) => candidate.id === viewId)
      const patch: Partial<DatabaseView> = {
        ...(filters && Object.keys(filters).length
          ? { filters: { ...target?.filters, ...filters } }
          : {}),
        ...(sort !== undefined ? { sort } : {}),
      }
      if (Object.keys(patch).length) {
        if (viewId === activeRef.current) updateView(patch)
        else pendingFilters.current = { viewId, patch }
      }
      current.onChange(link.drop)
    }
  }, [legacyKey, allViews, selectView, updateView])
  useEffect(() => {
    const pending = pendingFilters.current
    if (!pending || pending.viewId !== activeId) return
    pendingFilters.current = null
    updateView(pending.patch)
  }, [activeId, updateView])

  // A pinned view: `?savedView=<id>` opens that view once, then leaves the
  // URL. It waits for the person's own views (until then the page's defaults
  // show, and a view of theirs would look missing); a read that failed does
  // nothing, so a pin is never called gone on a guess.
  const t = useT()
  const { isPinned } = useNavMemory()
  const pinActions = useNavPinActions()
  const pathname = useRegisterPathname()
  const pinKeep = url.pin === false ? undefined : url.pin
  const pinKeepKey = JSON.stringify(pinKeep ?? {})
  const savedViewId = optionalSearchText(
    (search as Record<string, unknown>)[SAVED_VIEW_PARAM]
  )
  const handledSavedView = useRef<string | null>(null)
  const viewsStatus = views.status
  const pinTools = useRef({ isPinned, unpin: pinActions.unpin, t })
  useEffect(() => {
    pinTools.current = { isPinned, unpin: pinActions.unpin, t }
  })
  useEffect(() => {
    if (!savedViewId) {
      handledSavedView.current = null
      return
    }
    if (!allowed || viewsStatus !== "ready") return
    if (handledSavedView.current === savedViewId) return
    handledSavedView.current = savedViewId
    if (allViews.some((candidate) => candidate.id === savedViewId)) {
      selectView(savedViewId)
    } else {
      const tools = pinTools.current
      const href = viewPinHref(
        pathname,
        savedViewId,
        JSON.parse(pinKeepKey) as Record<string, unknown>
      )
      toast(tools.t("shell.viewGone"), {
        id: SAVED_VIEW_GONE_TOAST,
        ...(tools.isPinned(href) && {
          action: {
            label: tools.t("shell.pinRemove"),
            onClick: () => tools.unpin(href),
          },
        }),
      })
    }
    latest.current.onChange(patchOf<S>({ [SAVED_VIEW_PARAM]: undefined }))
  }, [
    savedViewId,
    allowed,
    viewsStatus,
    allViews,
    selectView,
    pathname,
    pinKeepKey,
  ])

  // The search: in the URL (`?q=`, settled there), or the page's own.
  const searchInUrl = base.search.inUrl !== false && (url as unknown) !== NO_URL
  const urlQuery = search.q ?? ""
  const [urlText, setUrlText] = useUrlSearchText(urlQuery, (q) =>
    onChange(patchOf<S>({ q }))
  )
  const [ownText, setOwnText] = useState("")
  const ownSettled = useDeferredValue(ownText)
  const text = searchInUrl ? urlText : ownText
  const setText = searchInUrl ? setUrlText : setOwnText
  const settledSearch = (searchInUrl ? urlQuery : ownSettled).trim()

  // Server rows, page by page (by offset or by cursor).
  const server = source.kind === "paged" ? source : null
  const cursor = source.kind === "cursor" ? source : null
  const remote = server ?? cursor
  const pageSize = remote?.pageSize ?? 50
  const query = remote
    ? remote.queryOf(view, settledSearch)
    : (undefined as unknown as Q)
  const offsetPaged = useDatabasePages<R>({
    queryKey: server
      ? server.queryKey(query, pageSize)
      : ["database-register", "offset-unused"],
    rowId,
    enabled: Boolean(server) && allowed && server?.enabled !== false,
    fetchPage: (offset, signal) =>
      server
        ? server.fetchPage(query, offset, pageSize, signal)
        : Promise.resolve({ rows: [], has_more: false }),
  })
  const cursorPaged = useDatabaseCursorPages<R>({
    queryKey: cursor
      ? cursor.queryKey(query, pageSize)
      : ["database-register", "cursor-unused"],
    rowId,
    enabled: Boolean(cursor) && allowed && cursor?.enabled !== false,
    retry: cursor?.retry,
    fetchPage: (next, signal) =>
      cursor
        ? cursor.fetchPage(query, next, pageSize, signal)
        : Promise.resolve({ rows: [], next: null }),
  })
  const paged = cursor ? cursorPaged : offsetPaged

  // Client rows, narrowed by the view and grown by Load more.
  const client = source.kind === "client" ? source : null
  const clientAll = client?.rows
  const clientMatch = client?.match
  const clientSearchText = client?.searchText
  // The React Compiler memoises this on its inputs.
  const clientShown = clientAll
    ? clientViewRows(clientAll, columns, view, {
        search: settledSearch,
        match: clientMatch,
        searchText: clientSearchText,
      })
    : []
  // A board shows every row, so each lane counts all its records.
  const clientStep =
    view.layout === "board"
      ? Number.POSITIVE_INFINITY
      : (client?.pageSize ?? Number.POSITIVE_INFINITY)
  const clientScope = `${view.id}\u0000${view.layout}\u0000${settledSearch}`
  const [clientLimit, setClientLimit] = useState({
    scope: clientScope,
    count: clientStep,
  })
  if (clientLimit.scope !== clientScope)
    setClientLimit({ scope: clientScope, count: clientStep })

  const sortRows = definition.sortRows
  const narrowRows = definition.narrowRows
  const rowInView = definition.rowInView
  const serverRows = rowInView
    ? paged.rows.filter((row) => rowInView(row, view, baseColumns))
    : paged.rows
  // Rules and later sort keys the server does not apply narrow and order
  // only the loaded rows; the toolbar says so while more can load.
  const serverTakes = remote?.serverTakes
  const localRules = client
    ? []
    : splitRules(viewRules(view), columns, serverTakes).client
  const localSorts = client ? [] : clientSortKeys(view, columns)
  const narrowLoaded = (all: readonly R[]): R[] => {
    const kept = narrowRows ? narrowRows(all, view, settledSearch) : [...all]
    const ruled = localRules.length
      ? applyViewRules(kept, columns, localRules)
      : kept
    const sorted = sortRows ? sortRows(ruled, view) : ruled
    return localSorts.length
      ? sortViewRows(sorted, columns, viewSorts(view))
      : sorted
  }
  const loaded = client
    ? clientShown.slice(0, clientLimit.count)
    : narrowLoaded(serverRows)
  const rows = viewRows(loaded, rowId, view)
  // Nesting: resolved against the settled search, so a branch can show
  // only matches (its query holds the search).
  const nestingContext: DatabaseNestingContext = { search: settledSearch, view }
  const tree =
    typeof definition.tree === "function"
      ? definition.tree(nestingContext)
      : definition.tree
  const detail =
    typeof definition.detail === "function"
      ? definition.detail(nestingContext)
      : definition.detail
  const total = client
    ? clientShown.length
    : narrowRows || localRules.length
      ? serverRows.length
      : paged.total
  const hasMore = client
    ? clientShown.length > clientLimit.count
    : paged.hasMore
  /**
   * What the view does to the loaded rows only, while more can load: the
   * toolbar says "Filters loaded rows only" (or "Sorts …").
   */
  const loadedOnly =
    !client && paged.hasMore && (localRules.length || localSorts.length)
      ? { filters: localRules.length > 0, sorts: localSorts.length > 0 }
      : null
  const loadMore = client
    ? () =>
        setClientLimit((current) => ({
          ...current,
          count: current.count + clientStep,
        }))
    : () => void paged.pages.fetchNextPage()
  const status = client ? client.status : paged.pages
  // The view just left held every loaded row: wait for the new view's own.
  const switching =
    !client &&
    paged.pages.isPlaceholderData &&
    serverRows.length === 0 &&
    paged.rows.length > 0
  const pending = client
    ? client.status.isPending
    : paged.pages.isPending || switching
  const loading = client
    ? Boolean(client.loading)
    : paged.pages.isPlaceholderData
  const fetchingMore = client ? false : paged.pages.isFetchingNextPage
  const anyLoaded = client ? Boolean(clientAll?.length) : serverRows.length > 0
  const loadFailed = status.isError && !anyLoaded
  // A failed Load more keeps the rows and offers the next page again.
  const moreFailed = !client && anyLoaded && paged.pages.isFetchNextPageError
  // A failed reload that kept the rows, said when the page words it.
  const keptFailed =
    Boolean(definition.loadError.kept) &&
    status.isError &&
    anyLoaded &&
    !moreFailed

  // Download: the whole view from the server, or the client's rows.
  const label = definition.label?.(view) ?? definition.title
  // What the view menu may pin: the open view, by address. Not offered
  // where the register has no address of its own, or in the Console.
  const viewPin: DatabaseViewPin | null =
    allowed &&
    (url as unknown) !== NO_URL &&
    url.pin !== false &&
    !browserOnly(base.views.storageKey)
      ? {
          href: viewPinHref(pathname, view.id, pinKeep),
          label: viewPinLabel(view.name, label),
        }
      : null
  const own = definition.download
  const queryClient = useQueryClient()
  const properties = definition.customProperties
  const collect = async (limit: number): Promise<CollectedRows<R>> => {
    if (own?.load) return own.load(query, limit)
    if (cursor)
      return collectPages<R, string>({
        limit,
        fetchPage: (next, size) => cursor.fetchPage(query, next, size),
      })
    if (server)
      return collectRegisterRows(
        (offset, size) => server.fetchPage(query, offset, size),
        limit
      )
    return { rows: [], truncated: false }
  }
  const download = useRegisterDownload<R>({
    name: label,
    columns: () =>
      definition.exportColumns?.(view) ??
      databaseExportColumns(viewColumns(definition.columns, view)),
    rows: client ? () => clientShown : undefined,
    load: remote
      ? async (limit) => {
          const collected = await collect(limit)
          // The shop's own columns read the values of every collected row,
          // not only the rows the screen loaded. Read them before narrowing,
          // which filters and sorts by those columns too.
          if (properties && properties.enabled !== false)
            await loadCustomExportValues(
              queryClient,
              properties.kind,
              collected.rows.map(properties.rowId ?? definition.rowId)
            )
          const rows = narrowLoaded(collected.rows)
          return { ...collected, rows }
        }
      : undefined,
    serverCsv: own?.serverCsv
      ? (limit) => own.serverCsv!(query, limit)
      : undefined,
    shopName: own?.shopName,
    limit: own?.limit,
    onError: own?.onError,
    disabled:
      !allowed ||
      Boolean(own?.disabled) ||
      (client ? !clientShown.length : false),
  })

  // Empty and no-match words; Clear filters empties the search and the
  // view's own filters the definition does not keep.
  const emptyWords = definition.empty.words({
    searched: Boolean(settledSearch),
    view,
    meta: cursor ? cursorPaged.meta : undefined,
    columns: baseColumns,
  })
  function clearFilters() {
    setText("")
    onChange({ ...url.clear, ...patchOf<S>({ q: undefined }) })
    const keep = definition.empty.keepFilters
    if (definition.empty.clearRules) views.clearRules()
    else if (keep) {
      const kept: DatabaseView["filters"] = {}
      for (const [id, values] of Object.entries(keep(view)))
        if (values) kept[id] = values
      views.update({ filters: kept })
    }
  }

  // The open record and New.
  const recordKey = record?.key
  const held = record?.held
  const [ownOpen, setOwnOpen] = useState<string | null>(null)
  const openId = recordKey
    ? (search[recordKey as keyof S] as string | undefined)
    : record
      ? ((held ? held.id : ownOpen) ?? undefined)
      : undefined
  /** Opens or closes a record the URL does not hold. */
  const setOpenHere = useCallback((id: string | null) => {
    const holder = latest.current.record?.held
    if (holder) holder.onChange(id)
    else setOwnOpen(id)
  }, [])
  useEffect(() => {
    latest.current.openId = openId
  })
  const addKey = newRecord?.key
  const canAdd = allowed && Boolean(newRecord?.allowed)
  const [localAdding, setLocalAdding] = useState(false)
  const [addedId, setAddedId] = useState<string | null>(null)
  if (addedId && openId === addedId) setAddedId(null)
  // Another record taking the form's place ends New, so leaving that record
  // does not bring the form back. (New itself is set just before the record
  // it opened over leaves the address, so both being set is not enough.)
  const [lastOpenId, setLastOpenId] = useState(openId)
  if (openId !== lastOpenId) {
    setLastOpenId(openId)
    if (openId) setLocalAdding(false)
  }
  const adding =
    canAdd &&
    (addKey ? Boolean(search[addKey as keyof S] || search.create) : localAdding)

  // The section menu's New arrives as `create=true`: open New and drop it.
  const createRequested = search.create === true
  useEffect(() => {
    if (!createRequested) return
    let active = true
    queueMicrotask(() => {
      if (!active) return
      const current = latest.current
      const key = current.record?.key
      const add = current.newRecord
      const permitted = allowed && Boolean(add?.allowed) && !add?.disabled
      setAddedId(null)
      // A page's own start opens New (its sheet, its history entry).
      if (permitted && add?.start) {
        current.onChange(
          patchOf<S>({
            create: undefined,
            ...(key ? { [key]: undefined } : {}),
          })
        )
        add.start()
        return
      }
      if (permitted && !add?.key) setLocalAdding(true)
      current.onChange(
        patchOf<S>({
          create: undefined,
          ...(key ? { [key]: undefined } : {}),
          ...(permitted && add?.key ? { [add.key]: true } : {}),
        })
      )
    })
    return () => {
      active = false
    }
  }, [createRequested, allowed])

  /** A saving record holds; a changed one asks first. */
  const mayLeave = useCallback(() => {
    const target = latest.current.record
    if (!target) return true
    if (target.locked) return false
    return target.confirmLeave ? target.confirmLeave() : true
  }, [])

  const startNew = () => {
    if (openId && !mayLeave()) return
    setAddedId(null)
    if (newRecord?.start) {
      newRecord.start()
      return
    }
    if (addKey) {
      onChange(
        patchOf<S>({
          [addKey]: true,
          ...(recordKey ? { [recordKey]: undefined } : {}),
        })
      )
      return
    }
    setLocalAdding(true)
    if (recordKey && openId) onChange(patchOf<S>({ [recordKey]: undefined }))
    else if (!recordKey && openId) setOpenHere(null)
  }
  const showNew = canAdd && !newRecord?.hiddenIn?.(view)
  const onNew = showNew ? startNew : undefined
  const newDisabled = showNew ? newRecord?.disabled : undefined

  const sheetLayout = useSheetLayout(
    record?.layoutStorageKey ?? "kawave.database.no-record",
    { onPhones: true }
  )
  const inPlace = record?.fullPage === "in-place"
  const inPlacePage = useInPlaceRecordPage(inPlace ? openId : undefined)
  const pageOpened = inPlacePage.opened
  const recordId = openId ?? addedId ?? undefined
  const pageOpen = inPlace && sheetLayout.fullPage && Boolean(recordId)

  // The row a view handed over, so the record shows it at once (a board
  // lane's row is not in the loaded rows); the loaded row wins once it is
  // there, so a save shows its refreshed values.
  const [openedRow, setOpenedRow] = useState<R>()
  const recordRow =
    (openId === undefined
      ? undefined
      : (rows.find((row) => rowId(row) === openId) ??
        // A client list holds every row, also those past Load more.
        clientAll?.find((row) => rowId(row) === openId))) ??
    (openedRow !== undefined &&
    openId !== undefined &&
    rowId(openedRow) === openId
      ? openedRow
      : undefined)

  const fullPage = sheetLayout.fullPage
  const openRow = useCallback(
    (row: R) => {
      const current = latest.current
      const target = current.record
      if (!target) {
        current.onOpenRow?.(row)
        return
      }
      const id = rowId(row)
      if (current.openId && current.openId !== id && !mayLeave()) return
      if (fullPage && target.fullPage !== "in-place") {
        target.fullPage.open(row)
        return
      }
      setOpenedRow(row)
      if (!target.key) {
        setOpenHere(id)
        return
      }
      const patch = patchOf<S>({ [target.key]: id })
      // An in-place full page gets its own history entry, so Back returns.
      if (fullPage && onPush) {
        pageOpened(id)
        onPush(patch)
      } else current.onChange(patch)
    },
    [fullPage, onPush, pageOpened, rowId, setOpenedRow, setOpenHere, mayLeave]
  )

  function closeRecord() {
    if (!mayLeave()) return
    setLocalAdding(false)
    setAddedId(null)
    if (record && !recordKey) setOpenHere(null)
    onChange(
      patchOf<S>({
        ...(recordKey ? { [recordKey]: undefined } : {}),
        ...(addKey ? { [addKey]: undefined } : {}),
      })
    )
  }

  // The rows on screen, told to the page when their ids change.
  const shownKey = onShownRows ? rows.map(rowId).join("\u0000") : ""
  const shownRows = useRef(rows)
  const latestShown = useRef(onShownRows)
  useEffect(() => {
    shownRows.current = rows
    latestShown.current = onShownRows
  })
  // Only a change of the shown ids tells the page again.
  useEffect(() => {
    if (shownKey !== "" || shownRows.current.length === 0)
      latestShown.current?.(shownRows.current)
  }, [shownKey])

  // The records whose shop values the rows need, told when they change:
  // the loaded rows (a rule the browser applies reads their values too)
  // and the open record. Rows read elsewhere (a client list, a board's
  // lanes, unfolded children) need every record's.
  const loadedIds = paged.rows.map(rowId)
  const valueIds =
    !onValueRecords || client || tree || view.layout === "board"
      ? null
      : openId === undefined || loadedIds.includes(openId)
        ? loadedIds
        : [...loadedIds, openId]
  const valueKey = valueIds === null ? null : valueIds.join("\u0000")
  const valueRecords = useRef({ ids: valueIds, tell: onValueRecords })
  useEffect(() => {
    valueRecords.current = { ids: valueIds, tell: onValueRecords }
  })
  useEffect(() => {
    const { ids, tell } = valueRecords.current
    tell?.(ids)
  }, [valueKey])

  useImperativeHandle(
    handle,
    () => ({
      openRecord: (id: string) => {
        const target = latest.current.record
        if (!target) return
        const row = shownRows.current.find(
          (candidate) => rowId(candidate) === id
        )
        if (fullPage && target.fullPage !== "in-place") {
          if (row) target.fullPage.open(row)
          else if (target.key)
            latest.current.onChange(patchOf<S>({ [target.key]: id }))
          else setOpenHere(id)
          return
        }
        if (row) setOpenedRow(row)
        if (!target.key) {
          setOpenHere(id)
          return
        }
        const patch = patchOf<S>({ [target.key]: id })
        if (fullPage && onPush) {
          pageOpened(id)
          onPush(patch)
        } else latest.current.onChange(patch)
      },
    }),
    [fullPage, onPush, pageOpened, rowId, setOpenHere]
  )

  // An open child: where it sits among the rows in memory, for previous
  // and next among its siblings and for the page to know its parent.
  const topOpen =
    openId === undefined || rows.some((row) => rowId(row) === openId)
  const place =
    topOpen || !tree || openId === undefined
      ? null
      : placeInTree(rows, rowId, tree, openId)
  const childRow =
    place?.siblings.find((row) => rowId(row) === openId) ??
    (openedRow !== undefined && rowId(openedRow) === openId
      ? openedRow
      : undefined)
  const switchRows: readonly R[] = place?.siblings ?? rows
  const slotIds = topOpen
    ? rows.map(rowId)
    : place
      ? place.siblings.map(rowId)
      : openId !== undefined
        ? [openId]
        : []

  const slot: DatabaseRecordSlot<R> = {
    id: recordId,
    row: recordRow ?? childRow,
    adding,
    sheetLayout,
    presentation: pageOpen ? "page" : "drawer",
    onBack: () => inPlacePage.back(closeRecord),
    ids: slotIds,
    onSwitch: (id) => {
      if (!mayLeave()) return
      setOpenedRow(switchRows.find((row) => rowId(row) === id))
      if (recordKey) onChange(patchOf<S>({ [recordKey]: id }))
      else setOpenHere(id)
    },
    depth: openId === undefined ? undefined : topOpen ? 0 : place?.depth,
    parent: place?.parent,
    onClose: closeRecord,
    onAdded: (id) => {
      setLocalAdding(false)
      setAddedId(id)
      if (!recordKey) setOpenHere(id)
      setText("")
      onChange(
        patchOf<S>({
          q: undefined,
          ...(recordKey ? { [recordKey]: id } : {}),
          ...(addKey ? { [addKey]: undefined } : {}),
        })
      )
      if (newRecord) toast.success(newRecord.saved)
    },
    views: views as DatabaseViews,
  }

  return {
    allowed,
    definition,
    views: views as DatabaseViews,
    view,
    label,
    viewPin,
    search: { value: text, onChange: setText },
    rows,
    total: switching ? undefined : total,
    /** Rules or sort keys applied to the loaded rows only (paged sources). */
    loadedOnly,
    pending,
    loading,
    more: { hasMore, pending: fetchingMore, load: loadMore },
    /** A failed Load more, with the rows still shown. */
    moreFailure: moreFailed
      ? {
          error: paged.pages.error,
          title: definition.loadError.more ?? "Could not load more rows",
        }
      : null,
    /** A failed reload with the last rows kept (`loadError.kept`). */
    keptFailure: keptFailed
      ? {
          error: status.error,
          title: definition.loadError.kept ?? "",
          retry: () => void status.refetch(),
          retrying: status.isFetching,
        }
      : null,
    failure: loadFailed
      ? {
          error: status.error,
          retry: () => void status.refetch(),
          retrying: status.isFetching,
        }
      : null,
    emptyWords,
    clearFilters,
    download,
    query,
    lanes: remote?.lanes,
    lanePageSize: remote?.lanePageSize ?? 25,
    onNew,
    newDisabled,
    tree,
    detail,
    peekId: openId ?? null,
    openRow: record || onOpenRow ? openRow : undefined,
    pageOpen,
    slot,
  }
}

/** How deep `placeInTree` looks: deeper rows open with no previous or next. */
const PLACE_DEPTH_LIMIT = 8

/**
 * Where a child row sits among the rows in memory: its siblings (its
 * parent's children), its depth and its parent. Branches that load by page
 * are not searched (their rows live in the table's cache), so a child of
 * one is not found and opens on its own.
 */
export function placeInTree<R>(
  rows: readonly R[],
  rowId: (row: R) => string,
  tree: DatabaseTree<R>,
  id: string
): { siblings: readonly R[]; depth: number; parent: R | undefined } | null {
  const walk = (
    level: readonly R[],
    depth: number,
    parent: R | undefined
  ): {
    siblings: readonly R[]
    depth: number
    parent: R | undefined
  } | null => {
    if (level.some((row) => rowId(row) === id))
      return { siblings: level, depth, parent }
    if (depth >= PLACE_DEPTH_LIMIT) return null
    for (const row of level) {
      const children = tree.childrenOf(row, depth)?.rows
      if (!children?.length) continue
      const found = walk(children, depth + 1, row)
      if (found) return found
    }
    return null
  }
  return walk(rows, 0, undefined)
}

/**
 * The open saved view of a register, read outside its page (the Console's
 * sidebar marks Approvals or Shops by it; a page whose server query
 * follows the view). The register page itself owns the views.
 */
export function useDatabaseRegisterView(
  views: DatabaseRegisterDefinition<unknown>["views"]
): DatabaseView {
  return useDatabaseViews(
    views.storageKey,
    views.defaults,
    views.firstGroup ?? null
  ).active
}
