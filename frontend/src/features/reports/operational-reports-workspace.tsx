import { useCallback, useMemo, useState, useSyncExternalStore } from "react"
import {
  useQuery,
  useQueryClient,
  type InfiniteData,
} from "@tanstack/react-query"
import { useNavigate } from "@tanstack/react-router"
import { Analytics01Icon } from "@hugeicons/core-free-icons"

import {
  searchViewRows,
  sortViewRows,
} from "@/components/database/database-engine"
import {
  viewColumns,
  viewRules,
  viewSorts,
  type DatabaseLayout,
} from "@/components/database/database-model"
import { DatabaseRegisterPage } from "@/components/database/database-register-page"
import { MoneyText } from "@/components/money-text"
import type { DatabaseLegacyLink } from "@/components/database/use-database-register-page"
import {
  cachedPages,
  type DatabaseCursorPage,
} from "@/components/database/use-database-pages"
import {
  fetchInventoryLocations,
  fetchOperationalReport,
  fetchOperationalReportCsv,
  type OperationalReportFilters,
} from "@/lib/api"
import { useAuth } from "@/lib/auth"
import { locationLabel } from "@/lib/location-label"
import { shopToday } from "@/lib/shop-time"
import { useBusinessToday } from "@/lib/use-business-today"
import { sumMoney, zeroMoney } from "@/lib/money"
import { keys } from "@/lib/query-keys"
import { isBooksRole } from "@/lib/roles"
import { useShopCapabilities } from "@/lib/settings-query"
import type {
  OperationalReport,
  OperationalReportKind,
  OperationalReportRow,
} from "@/lib/types"

import {
  DEFAULT_REPORT_VIEWS,
  reportColumns,
  reportExportColumns,
  reportFace,
  reportFilters,
  reportRowLabel,
  reportScopeOf,
  reportSearchText,
} from "./report-database"
import { ReportMenu } from "./report-menu"
import {
  REPORT_PAGE_SIZE,
  REPORT_VIEWS,
  SUMMARY_REPORT_KINDS,
  reportView,
  reportViewsStorageKey,
} from "./report-model"
import { ReportPeriodMenu } from "./report-period-menu"
import {
  periodLabel,
  presetDates,
  type ReportDates,
  type ReportPeriod,
  type ReportPeriodPreset,
} from "./report-period"
import type { ReportSearch } from "./report-search"

/** Reports are read-only tables and short lists; they have no board. */
const REPORT_LAYOUTS: readonly DatabaseLayout[] = ["table", "list"]

/** One report under one scope: dates, location and balance side. */
type ReportQuery = {
  kind: OperationalReportKind
  scope: Omit<OperationalReportFilters, "cursor" | "limit">
}

/** What the first page says about the whole report, for the empty words. */
type ReportMeta = Pick<OperationalReport, "availability" | "definition">

const reportRowId = (row: OperationalReportRow) => row.id

function reportQueryKey({ kind, scope }: ReportQuery, limit: number) {
  return [
    ...keys.operationalReport(
      kind,
      Object.fromEntries(
        Object.entries(scope).map(([key, value]) => [key, String(value)])
      )
    ),
    "pages",
    limit,
  ]
}

async function fetchReportPage(
  { kind, scope }: ReportQuery,
  cursor: string | null,
  limit: number
): Promise<DatabaseCursorPage<OperationalReportRow>> {
  const page = await fetchOperationalReport(kind, {
    ...scope,
    ...(cursor ? { cursor } : {}),
    limit,
  })
  return {
    rows: page.rows,
    next: page.next_cursor ?? null,
    meta: {
      availability: page.availability,
      definition: page.definition,
    } satisfies ReportMeta,
  }
}

/**
 * Whether the report on screen is fully loaded: its own page queries (the
 * ones the page observes, one per loaded page) have settled and one of them
 * has no next cursor. Read
 * from the query cache because the shared page shows the rows but keeps
 * Load more to itself; a new scope reads false until its own rows arrive.
 */
function useReportLoaded(kind: OperationalReportKind): boolean {
  const queryClient = useQueryClient()
  const loaded = useCallback(() => {
    const prefix = keys.operationalReport(kind, {}).slice(0, -1)
    const onScreen = queryClient
      .getQueryCache()
      .findAll({ queryKey: prefix, type: "active" })
      .filter((query) => query.queryKey.includes("pages"))
    return (
      onScreen.length > 0 &&
      onScreen.every((query) => query.state.fetchStatus === "idle") &&
      onScreen.some((query) => {
        const data = query.state.data as
          | DatabaseCursorPage<OperationalReportRow>
          | InfiniteData<DatabaseCursorPage<OperationalReportRow>>
          | undefined
        return cachedPages(data).at(-1)?.next === null
      })
    )
  }, [kind, queryClient])
  return useSyncExternalStore(
    (notify) => queryClient.getQueryCache().subscribe(notify),
    loaded,
    loaded
  )
}

/**
 * Older links carried the Location and the Money owed side in the URL: they
 * are laid over the open view's filters once and dropped.
 */
function reportLegacyLinks(
  kind: OperationalReportKind
): readonly DatabaseLegacyLink<ReportSearch>[] {
  return [
    {
      when: (search) =>
        Boolean(search.location) || search.balance === "payable",
      filters: (search) => ({
        ...(search.location ? { location: [search.location] } : {}),
        ...(search.balance === "payable" && kind === "dues"
          ? { balance: ["payable"] }
          : {}),
      }),
      drop: { location: undefined, balance: undefined },
    },
  ]
}

/** Clear filters also resets the period and any older link's fields. */
const REPORT_URL_CLEAR: Partial<ReportSearch> = {
  period: undefined,
  from: undefined,
  to: undefined,
  location: undefined,
  balance: undefined,
}

/**
 * `/reports`: the open report as a shared database (DESIGN.md "Database
 * views"). The Report menu in the title band picks the report (`kind`);
 * each report keeps its own saved views, with their sort, Location and
 * Balance filters and columns, in this browser. The Period (a preset or
 * exact dates) and the search live in the URL. The server does the dates,
 * Location and Balance and pages by cursor under Load more; the search and
 * the sort work on the rows loaded so far. Every cell only shows, and a
 * row's document or device number is its link. Download in More exports
 * the full result for the scope on screen, not just the loaded rows.
 */
export function OperationalReportsWorkspace({
  search,
  onSearchChange,
}: {
  search: ReportSearch
  onSearchChange: (patch: Partial<ReportSearch>) => void
}) {
  const { user } = useAuth()
  const navigate = useNavigate()
  const books = Boolean(user && isBooksRole(user.role))
  const capabilities = useShopCapabilities()
  const delivery = capabilities.delivery
  const reports = useMemo(
    () =>
      REPORT_VIEWS.filter(
        (item) => (books || !item.booksOnly) && (delivery || !item.deliveryOnly)
      ),
    [books, delivery]
  )
  const requestedKind = search.kind ?? "sales"
  const kind: OperationalReportKind = reports.some(
    (item) => item.value === requestedKind
  )
    ? requestedKind
    : "sales"
  const report = reportView(kind)
  // The money total of a complete result, over the rows on screen (a
  // search narrows it, so the words say so): a result with more to load
  // sums nothing.
  const loaded = useReportLoaded(kind)
  const [shownRows, setShownRows] = useState<readonly OperationalReportRow[]>(
    []
  )
  const totalField = report.total
  const footer =
    loaded && totalField && shownRows.length ? (
      <p className="text-sm text-muted-foreground">
        Total of shown rows:{" "}
        <MoneyText
          value={sumMoney(
            shownRows.map((row) => {
              const value = row[totalField]
              return typeof value === "string" ? value : zeroMoney()
            })
          )}
        />
      </p>
    ) : undefined

  const period: ReportPeriod =
    search.from || search.to ? "custom" : (search.period ?? "all")
  // Relative presets count back from the shop's business date (RPT-1); the
  // device's shop-zone date stands in only until the server answers.
  const relativePeriod = period !== "custom" && period !== "all"
  const businessToday = useBusinessToday({ enabled: relativePeriod })
  const dates = useMemo<ReportDates>(
    () =>
      period === "custom"
        ? { from: search.from ?? "", to: search.to ?? "" }
        : presetDates(period, businessToday ?? shopToday()),
    [period, search.from, search.to, businessToday]
  )

  const locations = useQuery({
    queryKey: keys.inventoryLocations,
    queryFn: fetchInventoryLocations,
  })
  const locationOptions = useMemo(
    () =>
      (locations.data ?? []).map((item) => ({
        value: item.id,
        label: locationLabel(item),
      })),
    [locations.data]
  )
  const columns = useMemo(() => reportColumns(kind, books), [kind, books])
  const filters = useMemo(
    () => reportFilters(kind, books, locationOptions),
    [kind, books, locationOptions]
  )
  const searchText = useMemo(() => reportSearchText(columns), [columns])
  const face = useMemo(() => reportFace(kind), [kind])
  const rowLabel = useMemo(() => reportRowLabel(kind), [kind])
  const legacy = useMemo(() => reportLegacyLinks(kind), [kind])

  // The scope on screen; Download uses the same scope without paging.
  const queryOf = useCallback(
    (view: Parameters<typeof reportScopeOf>[0]): ReportQuery => {
      const { location_id: locationId, entry_kind: entryKind } = reportScopeOf(
        view,
        kind,
        books
      )
      return {
        kind,
        scope: {
          ...(dates.from ? { from_date: dates.from } : {}),
          ...(dates.to ? { to_date: dates.to } : {}),
          ...(locationId ? { location_id: locationId } : {}),
          ...(entryKind ? { entry_kind: entryKind } : {}),
        },
      }
    },
    [kind, books, dates]
  )

  function openKind(next: OperationalReportKind) {
    onSearchChange({
      kind: next === "sales" ? undefined : next,
      q: undefined,
      balance: undefined,
      location: undefined,
    })
  }

  function choosePreset(next: ReportPeriodPreset) {
    onSearchChange({
      period: next === "all" ? undefined : next,
      from: undefined,
      to: undefined,
    })
  }

  function chooseDates(next: ReportDates) {
    onSearchChange({
      period: undefined,
      from: next.from || undefined,
      to: next.to || undefined,
    })
  }

  // A row opens the document or device it came from; rows without one open
  // nothing.
  const openRow = useCallback(
    (row: OperationalReportRow) => {
      if (kind === "stock_age") {
        // The device's sheet over the register, as `deviceHref` builds it.
        if (row.device_id)
          void navigate({
            to: "/devices",
            search: { device: row.device_id },
          })
      } else if (row.document_id) {
        void navigate({
          to: "/documents/$documentId",
          params: { documentId: row.document_id },
        })
      }
    },
    [kind, navigate]
  )

  return (
    <DatabaseRegisterPage
      definition={{
        title: "Reports",
        icon: Analytics01Icon,
        moreLabel: "More report actions",
        noun: ["row", "rows"],
        label: () => report.label,
        views: {
          storageKey: reportViewsStorageKey(kind),
          defaults: DEFAULT_REPORT_VIEWS[kind],
        },
        columns,
        filters,
        layouts: REPORT_LAYOUTS,
        rowId: reportRowId,
        rowLabel,
        face,
        reorderable: false,
        // Reports have no server search or sort: the engine searches and
        // sorts the rows loaded so far, by every sort key and each column's
        // type (the server keeps its own order until a sort is chosen).
        narrowRows: (rows, _view, term) =>
          searchViewRows(rows, columns, term, searchText),
        sortRows: (rows, view) => sortViewRows(rows, columns, viewSorts(view)),
        search: {
          label: "Search this report",
          placeholder: "Find in the rows loaded…",
        },
        source: {
          kind: "cursor",
          queryOf,
          queryKey: reportQueryKey,
          fetchPage: fetchReportPage,
          pageSize: REPORT_PAGE_SIZE,
        },
        // CSV is the server's own export (full scope and every field);
        // Excel and PDF are built from the same scope's rows in the columns
        // on screen.
        download: {
          serverCsv: async ({ kind: csvKind, scope }) => ({
            text: await fetchOperationalReportCsv(csvKind, scope),
            truncated: false,
          }),
        },
        exportColumns: (view) =>
          reportExportColumns(viewColumns(columns, view)),
        empty: {
          icon: report.icon,
          // A view's own filters are the view; the period and the search
          // narrow it.
          words: ({ searched, view, meta }) => {
            const first = meta as ReportMeta | undefined
            if (first?.availability === "unavailable")
              return {
                title: "Report unavailable",
                description: first.definition,
                filtered: false,
              }
            const filtered =
              searched ||
              period !== "all" ||
              Object.keys(view.filters).length > 0 ||
              viewRules(view).length > 0
            return filtered
              ? {
                  title: "Nothing matches these filters",
                  description:
                    "Try another period, location, filter or search.",
                  filtered: true,
                }
              : { title: `No ${report.unit} yet`, filtered: false }
          },
          clearRules: true,
        },
        loadError: {
          title: "Could not load the report",
          more: "Could not load more rows",
          // A result loaded before stays, under Try again.
          kept: "Could not refresh the report",
        },
      }}
      url={{
        search,
        onChange: onSearchChange,
        clear: REPORT_URL_CLEAR,
        // Each report is a register of its own on this route.
        pin: kind === "sales" ? {} : { kind },
      }}
      legacy={legacy}
      onShownRows={setShownRows}
      footer={footer}
      // Till history, the Activity log and the sales summaries have no
      // document to open.
      onOpenRow={
        kind === "shifts" || kind === "audit" || SUMMARY_REPORT_KINDS.has(kind)
          ? undefined
          : openRow
      }
      titleBand={{
        actions: (
          <ReportMenu kind={kind} reports={reports} onChoose={openKind} />
        ),
      }}
      toolbarActions={
        <ReportPeriodMenu
          period={period}
          label={periodLabel(period, dates)}
          dates={dates}
          onChoosePreset={choosePreset}
          onChooseDates={chooseDates}
        />
      }
    />
  )
}
