import { useMemo, type ReactNode } from "react"
import type { IconSvgElement } from "@hugeicons/react"

import {
  searchViewRows,
  sortViewRows,
} from "@/components/database/database-engine"
import type { DatabaseFace } from "@/components/database/database-layouts"
import {
  viewSorts,
  type DatabaseColumn,
  type DatabaseGroup,
  type DatabaseView,
} from "@/components/database/database-model"
import { DatabaseRegisterPage } from "@/components/database/database-register-page"
import type {
  DatabaseCursorSource,
  DatabaseDownloadOptions,
  DatabaseRegisterDefinition,
  DatabaseRegisterRecord,
} from "@/components/database/use-database-register-page"
import type {
  WorkspaceToolbarMoreAction,
  WorkspaceToolbarPrimaryAction,
  WorkspaceToolbarProps,
} from "@/components/workspace-toolbar"
import { CONSOLE_EXPORT_ROW_LIMIT } from "@/lib/export-table"
import { useT } from "@/lib/i18n/i18n"

import {
  CONSOLE_PAGE_ROWS,
  consoleFiltersMatch,
  type ConsoleFilter,
} from "./console-database-model"
import { ConsolePeek } from "./console-peek"

/** The same empty list every time, so an unused prop never changes. */
const NONE: readonly never[] = []

/** A Console list keeps its search and open record in the page, not the URL. */
type ConsoleListSearch = { q?: string; create?: boolean }

/** A loaded list never reloads through the register (the page refreshes it). */
const LOADED = {
  isPending: false,
  isError: false,
  error: null,
  isFetching: false,
  refetch: () => undefined,
}

/**
 * The peek's Drawer or Full page choice: a Console peek is always the
 * drawer, so nothing ever writes this key.
 */
const CONSOLE_PEEK_LAYOUT_KEY = "kawave.console.peek.layout"

/** What the generic side peek of a list shows for a record. */
export type ConsoleListPeek<R> = {
  /** One record's word: "member", "plan". */
  noun: string
  label: (row: R) => string
  title: (row: R) => string
  /** The name field's label, such as "Plan name". */
  titleLabel: string
  propertiesLabel: string
  leading?: ReactNode
  chips?: (row: R) => ReactNode
  /** The ⋯ menu's rows: the record's explicit Console actions. */
  menu?: (row: R) => ReactNode
  menuLabel?: (row: R) => string
  sections?: (row: R) => ReactNode
}

/**
 * A Console list on the shared register page (`DatabaseRegisterPage`,
 * DESIGN.md "Database views"): the title band with More (Download, the
 * page's actions, Refresh), the view tabs with filter, sort and search, the
 * table, list or board, and a side peek for the open record. The Console
 * reads most lists in full: the shared engine applies the view's filters,
 * typed rules, sort and the search to the loaded rows, 50 at a time with
 * Load more. A `source` reads the list a page at a time by cursor instead
 * (the Activity log), and the same filters, search and sort narrow the
 * pages loaded. Every cell only shows: the Console
 * changes things through its explicit actions, which ask why.
 *
 * The open record is the list's own unless the page holds it: `peekId`
 * with `onPeekChange` (a page with several lists keeps one peek open at a
 * time).
 */
export function ConsoleList<R, Q = undefined>({
  label,
  title,
  titleIcon,
  noun,
  storageKey,
  defaults,
  firstGroup = null,
  columns,
  filters = NONE,
  groups = NONE,
  rows,
  source,
  rowId,
  rowLabel,
  face,
  rowMuted,
  searchText,
  searchWords,
  state,
  banner,
  emptyTitle,
  emptyNote,
  noMatchTitle,
  noMatchNote,
  emptyIcon,
  readOnlyEmpty = false,
  loadError,
  section = false,
  moreLabel,
  refresh,
  download,
  moreActions = NONE,
  primaryAction,
  titleFilters,
  titleChips,
  loading = false,
  peek,
  peekId,
  onPeekChange,
  onShownRows,
}: {
  /** The register's name: the frame's label and a download's file name. */
  label: string
  title: string
  titleIcon: IconSvgElement
  /** What a row is, singular and plural: ["member", "members"]. */
  noun: readonly [string, string]
  /** `kawave.console.<page>.views.v1`. */
  storageKey: string
  /** Stable while the language stays (memoize them on the words). */
  defaults: readonly DatabaseView[]
  firstGroup?: string | null
  columns: readonly DatabaseColumn<R>[]
  filters?: readonly ConsoleFilter<R>[]
  groups?: readonly DatabaseGroup<R>[]
  /** The whole list, read by the page; leave it out with a `source`. */
  rows?: readonly R[]
  /** The list's pages by cursor (the Activity log), read by the register. */
  source?: DatabaseCursorSource<R, Q>
  rowId: (row: R) => string
  rowLabel: (row: R) => string
  face: (row: R) => DatabaseFace
  rowMuted?: (row: R) => boolean
  /** What the search looks in; every column's text when left out. */
  searchText?: (row: R) => string
  /** The search box's names; "Search" when left out. */
  searchWords?: { label: string; placeholder: string }
  /** Loading, a failed first load or an ended session, instead of the register. */
  state?: ReactNode
  /** Above the register, such as a failed refresh that kept the last rows. */
  banner?: ReactNode
  emptyTitle: string
  emptyNote?: string
  /** "Nothing matches these filters." when left out. */
  noMatchTitle?: string
  noMatchNote?: string
  emptyIcon: IconSvgElement
  /** Nothing yet and this person cannot add the first record. */
  readOnlyEmpty?: boolean
  /** A `source`'s failed load, and a failed reload that kept the rows. */
  loadError?: { title: string; kept?: string; more?: string }
  /**
   * One of several lists on a page: its title is a section heading and the
   * page keeps the title band, More and any primary action.
   */
  section?: boolean
  moreLabel?: string
  refresh?: WorkspaceToolbarMoreAction
  /** Download's own options (a `source`'s server CSV, a failure hook). */
  download?: DatabaseDownloadOptions<R, Q>
  moreActions?: readonly WorkspaceToolbarMoreAction[]
  primaryAction?: WorkspaceToolbarPrimaryAction | null
  titleFilters?: WorkspaceToolbarProps["filters"]
  titleChips?: WorkspaceToolbarProps["chips"]
  /** More rows are loading: the last rows stay, dimmed. */
  loading?: boolean
  peek?: ConsoleListPeek<R>
  peekId?: string | null
  /** The open record changed (null: closed); the caller holds it. */
  onPeekChange?: (id: string | null) => void
  /** Told the rows on screen when they change (names to look up). */
  onShownRows?: (rows: readonly R[]) => void
}) {
  const t = useT()
  // The view's toolbar filters; the engine adds its rules, search and sort.
  const match = useMemo(() => consoleFiltersMatch(filters), [filters])

  const definition: DatabaseRegisterDefinition<R, Q> = {
    title,
    icon: titleIcon,
    moreLabel: moreLabel ?? t("toolbar.more"),
    noun,
    label: () => label,
    views: { storageKey, defaults, firstGroup },
    columns,
    filters,
    groups,
    rowId,
    rowLabel,
    face,
    rowMuted,
    search: {
      label: searchWords?.label ?? t("toolbar.search"),
      placeholder: searchWords?.placeholder ?? t("toolbar.search"),
      inUrl: false,
    },
    source: source ?? {
      kind: "client",
      rows: rows ?? NONE,
      status: LOADED,
      match,
      searchText,
      pageSize: CONSOLE_PAGE_ROWS,
      loading,
    },
    // A cursor's pages narrow in the browser: the view's filters and the
    // search keep the rows loaded, and the engine sorts them by every key
    // (the Console's cursors keep their own order until a sort is chosen).
    narrowRows: source
      ? (loaded: readonly R[], view: DatabaseView, search: string) =>
          searchViewRows(
            loaded.filter((row) => match(row, view)),
            columns,
            search,
            searchText
          )
      : undefined,
    sortRows: source
      ? (loaded: readonly R[], view: DatabaseView) =>
          sortViewRows(loaded, columns, viewSorts(view))
      : undefined,
    download: {
      shopName: "Khanect Console",
      limit: CONSOLE_EXPORT_ROW_LIMIT,
      ...download,
    },
    empty: {
      icon: emptyIcon,
      words: ({ searched }) =>
        searched
          ? {
              title: noMatchTitle ?? t("console.activity.empty"),
              description: noMatchNote,
              filtered: true,
            }
          : {
              title: emptyTitle,
              description: emptyNote,
              filtered: false,
              readOnly: readOnlyEmpty,
            },
    },
    loadError: loadError ?? { title: emptyTitle },
  }

  const record: DatabaseRegisterRecord<R, ConsoleListSearch> | undefined = peek
    ? {
        held: onPeekChange
          ? { id: peekId ?? null, onChange: onPeekChange }
          : undefined,
        layoutStorageKey: CONSOLE_PEEK_LAYOUT_KEY,
        fullPage: "in-place",
        render: (slot) => (
          <ConsolePeek
            row={slot.row}
            rowId={rowId}
            ids={slot.ids}
            columns={columns}
            views={slot.views}
            onSwitch={slot.onSwitch}
            onClose={slot.onClose}
            {...peek}
          />
        ),
      }
    : undefined

  return (
    <DatabaseRegisterPage<R, Q, ConsoleListSearch>
      definition={definition}
      record={record}
      section={section}
      banner={banner}
      state={state}
      moreActions={[...moreActions, ...(refresh ? [refresh] : [])]}
      titleBand={{ filters: titleFilters, chips: titleChips, primaryAction }}
      onShownRows={onShownRows}
    />
  )
}
