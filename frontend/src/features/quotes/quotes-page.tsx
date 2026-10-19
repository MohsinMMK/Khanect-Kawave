import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import type { ReactNode } from "react"
import { Link, useNavigate } from "@tanstack/react-router"
import { HugeiconsIcon } from "@hugeicons/react"
import { InboxIcon, FileDollarIcon } from "@hugeicons/core-free-icons"
import { toast } from "sonner"

import { AppSelect } from "@/components/app-select"
import { IconTile } from "@/components/icon-tile"
import { LoadMoreRecords } from "@/components/load-more-records"
import { MoneyText } from "@/components/money-text"
import { QueryGate } from "@/components/query-state"
import { useSheetLayout } from "@/components/record-sheet-model"
import {
  RecordsTable,
  type RecordsTableColumn,
  type RecordsTableColumnMenu,
} from "@/components/records-table"
import { TextCell } from "@/components/register-cells"
import { RegisterDisplayMenu } from "@/components/register-display-menu"
import { RegisterViewTabs } from "@/components/register-view-tabs"
import { Button } from "@/components/ui/button"
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty"
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field"
import { Tabs } from "@/components/ui/tabs"
import {
  WorkspaceToolbar,
  type WorkspaceToolbarChip,
} from "@/components/workspace-toolbar"
import { useDocumentSettingsActionGroup } from "@/features/sales-documents/document-settings-action"
import { QuoteStatusDot } from "@/features/sales-documents/document-status-dots"
import { useRegisterRow } from "@/features/sales-documents/use-register-row"
import { useNewSale } from "@/features/sell/use-new-sale"
import {
  useRegisterTabs,
  useStoredColumnOrder,
  useStoredHiddenColumns,
} from "@/lib/register-preferences"
import { businessQueryKey } from "@/lib/session-runtime"
import type {
  SalesWorkPage,
  SalesWorkSort,
  SalesWorkSortKey,
  SalesWorkSummary,
} from "@/lib/types"
import { kindLabel } from "./quote-lines"
import {
  QUOTE_PAGE_SIZE,
  useQuotePages,
  useQuoteTotals,
} from "./quote-register-query"
import {
  QuoteBoardView,
  QuoteCardsView,
  QuoteOverview,
  type QuoteViewProps,
} from "./quote-register-views"
import {
  DEFAULT_QUOTE_SORT,
  quoteSort,
  quoteView,
  type QuoteView,
  type QuotesSearch,
} from "./quote-search"
import { QUOTE_LAYOUT_STORAGE_KEY } from "./quote-sheet-model"
import { QuoteSidePanel } from "./quote-side-panel"
import {
  DEFAULT_QUOTE_TABS,
  OPTIONAL_QUOTE_COLUMN_IDS,
  OPTIONAL_QUOTE_COLUMNS,
  QUOTE_COLUMN_IDS,
  QUOTE_COLUMN_ORDER_STORAGE_KEY,
  QUOTE_COLUMNS_STORAGE_KEY,
  QUOTE_SORT_OPTIONS,
  QUOTE_TABS_STORAGE_KEY,
  QUOTE_VIEWS,
  type OptionalQuoteColumn,
  type QuoteColumn,
} from "./quote-views"
import {
  STAGE_OPTIONS,
  TYPE_OPTIONS,
  formatQuoteDay,
  quoteExpired,
  quoteStageDefinition,
  salesWorkPartyName,
  type QuoteStage,
} from "./quotes-filters"

/**
 * `/quotes`: quotations, sales orders and older held sales in views the
 * viewer picks (List, Board, Cards, Overview). View, search, type, stage,
 * sort and the record shown in the side panel live in the URL (defaults
 * omitted); the full record opens at `/quotes/$workId`.
 */
export function QuotesPage({
  search,
  onSearchChange,
}: {
  search: QuotesSearch
  /** Writes changed register state to the URL, replacing history. */
  onSearchChange: (patch: Partial<QuotesSearch>) => void
}) {
  const view = quoteView(search)
  const tabs = useRegisterTabs(
    QUOTE_TABS_STORAGE_KEY,
    QUOTE_VIEWS,
    DEFAULT_QUOTE_TABS
  )
  const { hidden: hiddenColumns, toggle: toggleColumn } =
    useStoredHiddenColumns(QUOTE_COLUMNS_STORAGE_KEY, OPTIONAL_QUOTE_COLUMN_IDS)
  const { order: columnOrder, move: moveColumn } = useStoredColumnOrder(
    QUOTE_COLUMN_ORDER_STORAGE_KEY,
    QUOTE_COLUMN_IDS
  )
  const { openSale, warmSale } = useNewSale()
  const settingsGroup = useDocumentSettingsActionGroup()

  const urlQuery = search.q ?? ""
  const [text, setText] = useState(urlQuery)
  const latest = useRef({ onSearchChange, urlQuery })
  useEffect(() => {
    latest.current = { onSearchChange, urlQuery }
  })
  useEffect(() => {
    const timer = window.setTimeout(() => {
      const next = text.trim()
      if (next !== latest.current.urlQuery.trim())
        latest.current.onSearchChange({ q: next || undefined })
    }, 250)
    return () => window.clearTimeout(timer)
  }, [text])
  // Adopt a query changed from outside the page, such as plain /quotes.
  const [previousUrlQuery, setPreviousUrlQuery] = useState(urlQuery)
  if (previousUrlQuery !== urlQuery) {
    setPreviousUrlQuery(urlQuery)
    if (urlQuery.trim() !== text.trim()) setText(urlQuery)
  }

  const settledSearch = urlQuery.trim()
  const kind = search.type
  // The Stage filter narrows the record views; Overview shows every stage.
  const stage = view === "overview" ? undefined : search.stage
  const sort = quoteSort(search)
  const totals = useQuoteTotals({ settledSearch, kind })

  // The register row a view handed over, so the panel shows it at once. The
  // panel reads the row's latest copy from the cached register pages, so a
  // change that refreshes the register shows at once; the handed-over copy
  // stands in only while no cached page holds the row.
  const [openedRow, setOpenedRow] = useState<SalesWorkSummary>()
  const registerRow = useRegisterRow<SalesWorkPage, SalesWorkSummary>(
    businessQueryKey(["sales-work", "pages"] as const),
    search.quote,
    quoteRowsOf
  )
  const panelRow =
    registerRow ??
    (openedRow && openedRow.id === search.quote ? openedRow : undefined)
  // With the Full page layout a row opens the record's page as a new step,
  // so Back returns to this register as it was left.
  const navigate = useNavigate()
  const sheetLayout = useSheetLayout(QUOTE_LAYOUT_STORAGE_KEY, {
    onPhones: true,
  })
  const { fullPage } = sheetLayout
  const openRow = useCallback(
    (row: SalesWorkSummary) => {
      if (fullPage) {
        void navigate({ to: "/quotes/$workId", params: { workId: row.id } })
        return
      }
      setOpenedRow(row)
      onSearchChange({ quote: row.id })
    },
    [fullPage, navigate, onSearchChange]
  )

  function openView(next: QuoteView) {
    // Overview has no Stage filter, so entering it clears the stage rather
    // than keeping a filter the viewer cannot see.
    onSearchChange(
      next === "overview"
        ? { view: next, stage: undefined }
        : { view: next === "list" ? undefined : next }
    )
  }

  function clearFilters() {
    setText("")
    onSearchChange({ q: undefined, type: undefined, stage: undefined })
  }

  function setSort(next: SalesWorkSort) {
    onSearchChange({ sort: next === DEFAULT_QUOTE_SORT ? undefined : next })
  }
  const [sortKey, sortDirection] = sort.split("_") as [
    SalesWorkSortKey,
    "asc" | "desc",
  ]

  const shownIds = useMemo(
    () =>
      columnOrder.filter(
        (id) => !hiddenColumns.includes(id as OptionalQuoteColumn)
      ),
    [columnOrder, hiddenColumns]
  )
  const columns = useMemo(() => {
    const byId = quoteColumns(openRow)
    return shownIds.map((id) => byId[id])
  }, [openRow, shownIds])
  const columnMenu: RecordsTableColumnMenu = {
    onSort: (key, next) =>
      setSort(next ? `${key as SalesWorkSortKey}_${next}` : DEFAULT_QUOTE_SORT),
    onMove: (id, offset) => moveColumn(id as QuoteColumn, offset, shownIds),
    onHide: (id) => {
      const column = id as OptionalQuoteColumn
      toggleColumn(column, false)
      const label =
        OPTIONAL_QUOTE_COLUMNS.find((item) => item.id === column)?.label ??
        "Column"
      toast(`${label} hidden.`, {
        description: "Show it again from Display.",
        action: {
          label: "Show again",
          onClick: () => toggleColumn(column, true),
        },
      })
    },
  }

  const viewProps: QuoteViewProps = {
    query: { settledSearch, kind, sort },
    stage,
    totals: totals.data,
    selectedId: search.quote,
    onOpen: openRow,
    onSortChange: setSort,
  }

  const stageLabel = STAGE_OPTIONS.find((option) => option.value === stage)
  const typeLabel = TYPE_OPTIONS.find((option) => option.value === kind)
  const chips: WorkspaceToolbarChip[] = [
    stage && stageLabel
      ? {
          key: "stage",
          kind: "Stage",
          label: stageLabel.label,
          clearLabel: "Clear stage filter",
          onClear: () => onSearchChange({ stage: undefined }),
        }
      : null,
    kind && typeLabel
      ? {
          key: "type",
          kind: "Type",
          label: typeLabel.label,
          clearLabel: "Clear type filter",
          onClear: () => onSearchChange({ type: undefined }),
        }
      : null,
  ].filter((chip) => chip !== null)

  return (
    <div className="flex min-w-0 flex-col gap-6">
      <Tabs
        value={view}
        onValueChange={(value) => openView(value as QuoteView)}
      >
        <WorkspaceToolbar
          title="Quotes"
          titleIcon={FileDollarIcon}
          viewRow
          view={
            <RegisterViewTabs
              views={QUOTE_VIEWS}
              tabs={tabs.tabs}
              active={view}
              label="Quote views"
              onOpen={openView}
              onAdd={tabs.add}
              onRemove={tabs.remove}
            />
          }
          search={{
            id: "quotes-search",
            label: "Search quotes",
            placeholder: "Find quote number or customer",
            shortPlaceholder: "Search",
            value: text,
            onValueChange: setText,
          }}
          actions={
            view === "overview" ? undefined : (
              <RegisterDisplayMenu<SalesWorkSortKey, OptionalQuoteColumn>
                sortKey={sortKey}
                direction={sortDirection}
                options={QUOTE_SORT_OPTIONS}
                onSortChange={(key, next) => setSort(`${key}_${next}`)}
                columns={view === "list" ? OPTIONAL_QUOTE_COLUMNS : undefined}
                hiddenColumns={hiddenColumns}
                onToggleColumn={toggleColumn}
              />
            )
          }
          filters={{
            appliedCount: (stage ? 1 : 0) + (kind ? 1 : 0),
            onClear: () =>
              onSearchChange({ stage: undefined, type: undefined }),
            children: (
              <FieldGroup>
                {view === "overview" ? null : (
                  <Field>
                    <FieldLabel htmlFor="quotes-stage-filter">Stage</FieldLabel>
                    <AppSelect
                      id="quotes-stage-filter"
                      placeholder="All stages"
                      clearLabel="All stages"
                      value={stage ?? ""}
                      onChange={(value) => {
                        const next = STAGE_OPTIONS.find(
                          (option) => option.value === value
                        )
                        onSearchChange({ stage: next ? next.value : undefined })
                      }}
                      options={[...STAGE_OPTIONS]}
                    />
                  </Field>
                )}
                <Field>
                  <FieldLabel htmlFor="quotes-type-filter">Type</FieldLabel>
                  <AppSelect
                    id="quotes-type-filter"
                    placeholder="All types"
                    clearLabel="All types"
                    value={kind ?? ""}
                    onChange={(value) => {
                      const next = TYPE_OPTIONS.find(
                        (option) => option.value === value
                      )
                      onSearchChange({ type: next ? next.value : undefined })
                    }}
                    options={[...TYPE_OPTIONS]}
                  />
                </Field>
              </FieldGroup>
            ),
          }}
          chips={chips}
          moreLabel="More quote actions"
          onMorePrefetch={warmSale}
          moreActions={[
            {
              label: "New sale",
              shortcut: "Alt+N",
              onSelect: () => openSale(),
            },
            ...(settingsGroup?.actions.flatMap((action) =>
              action.link ? [{ label: action.label, render: action.link }] : []
            ) ?? []),
          ]}
          primaryAction={{
            label: "New quote",
            shortLabel: "New",
            render: <Link to="/quotes/new" search={{}} />,
          }}
        />
        <section
          aria-label="Quotes"
          // Every view keeps 16px clear of the view row's rule, as on Invoices.
          className="flex min-w-0 flex-col gap-4 pt-4"
          data-view={view}
        >
          <QuoteViewContent
            view={view}
            viewProps={viewProps}
            columns={columns}
            columnMenu={columnMenu}
            totals={totals}
            filtered={Boolean(settledSearch || kind || stage)}
            onClearFilters={clearFilters}
            onShowStage={(next) =>
              onSearchChange({ view: undefined, stage: next })
            }
          />
        </section>
      </Tabs>
      <QuoteSidePanel
        workId={search.quote}
        row={panelRow}
        sheetLayout={sheetLayout}
        onClose={() => onSearchChange({ quote: undefined })}
      />
    </div>
  )
}

/** Renders the active view; one case per view. */
function QuoteViewContent({
  view,
  viewProps,
  columns,
  columnMenu,
  totals,
  filtered,
  onClearFilters,
  onShowStage,
}: {
  view: QuoteView
  viewProps: QuoteViewProps
  columns: RecordsTableColumn<SalesWorkSummary>[]
  columnMenu: RecordsTableColumnMenu
  totals: ReturnType<typeof useQuoteTotals>
  filtered: boolean
  onClearFilters: () => void
  onShowStage: (stage: QuoteStage) => void
}) {
  const empty = (
    <QuotesEmpty filtered={filtered} onClearFilters={onClearFilters} />
  )
  switch (view) {
    case "list":
      return (
        <QuoteList
          {...viewProps}
          columns={columns}
          columnMenu={columnMenu}
          empty={empty}
        />
      )
    case "board":
      return <QuoteBoardView {...viewProps} />
    case "cards":
      return <QuoteCardsView {...viewProps} empty={empty} />
    case "overview":
      return (
        <QuoteOverview
          {...viewProps}
          totalsPending={totals.isPending}
          totalsError={totals.isError}
          onRetryTotals={() => void totals.refetch()}
          onShowStage={onShowStage}
        />
      )
  }
}

function QuoteList({
  columns,
  empty,
  query,
  stage,
  selectedId,
  onOpen,
  columnMenu,
}: QuoteViewProps & {
  columns: RecordsTableColumn<SalesWorkSummary>[]
  columnMenu: RecordsTableColumnMenu
  empty: ReactNode
}) {
  const { pages, rows, hasMore } = useQuotePages({
    ...query,
    stage: stage ? quoteStageDefinition(stage).server : undefined,
    limit: QUOTE_PAGE_SIZE,
  })
  // The register pages have no server count, so the footer counts the
  // loaded rows and says "shown" while more pages wait.
  const count = `${rows.length.toLocaleString("en")} ${rows.length === 1 ? "quote" : "quotes"}`
  return (
    <QueryGate
      isPending={pages.isPending}
      error={pages.isFetchNextPageError ? null : pages.error}
      onRetry={() => void pages.refetch()}
      recovery="Quotes could not be loaded. Check the connection and try again."
    >
      {rows.length === 0 ? (
        empty
      ) : (
        <RecordsTable
          density="register"
          dividers={false}
          rows={rows}
          columns={columns}
          caption="Quotes"
          emptyTitle="No quotes"
          emptyDescription=""
          onRowClick={onOpen}
          selectedRowId={selectedId}
          sort={quoteTableSort(query.sort)}
          columnMenu={columnMenu}
          columnFit
          pinFirstColumn
          footer={hasMore ? `${count} shown` : `Total: ${count}`}
        />
      )}
      <LoadMoreRecords
        hasMore={hasMore}
        pending={pages.isFetchingNextPage}
        onLoad={() => void pages.fetchNextPage()}
        label="Load more quotes"
        pendingLabel="Loading quotes…"
      />
      {pages.isFetchNextPageError ? (
        <p role="alert" className="text-sm text-destructive">
          More quotes could not be loaded. Use Load more quotes to retry.
        </p>
      ) : null}
    </QueryGate>
  )
}

/**
 * No records at all is a first-run invitation (the header's New quote is the
 * action, so it is not repeated here); otherwise filters hide every record.
 */
function QuotesEmpty({
  filtered,
  onClearFilters,
}: {
  filtered: boolean
  onClearFilters: () => void
}) {
  return (
    <Empty className="min-h-64" kind={filtered ? "no-results" : "nothing-yet"}>
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <HugeiconsIcon icon={InboxIcon} aria-hidden="true" />
        </EmptyMedia>
        <EmptyTitle role="heading" aria-level={2}>
          {filtered ? "No matching quotes" : "Create your first quote"}
        </EmptyTitle>
        <EmptyDescription>
          {filtered
            ? "Try another number, customer, type or stage."
            : "Saved quotes appear here."}
        </EmptyDescription>
      </EmptyHeader>
      {filtered ? (
        <EmptyContent>
          <Button type="button" variant="outline" onClick={onClearFilters}>
            Clear filters
          </Button>
        </EmptyContent>
      ) : null}
    </Empty>
  )
}

/** The rows of one cached quote register page. */
function quoteRowsOf(page: SalesWorkPage): readonly SalesWorkSummary[] {
  return page.items
}

/** The register order as `RecordsTable` reads it. */
function quoteTableSort(sort: SalesWorkSort) {
  const [key, direction] = sort.split("_") as [string, "asc" | "desc"]
  return { key, direction }
}

/** Every List column by id; the viewer's order and hidden set pick from it. */
function quoteColumns(
  /** Shows the row in the side panel. */
  onOpen: (row: SalesWorkSummary) => void
): Record<QuoteColumn, RecordsTableColumn<SalesWorkSummary>> {
  // One line per record at every width, as on Customers: narrower screens
  // drop columns, the table scrolls sideways when it still does not fit,
  // and the side panel holds the rest.
  return {
    number: {
      id: "number",
      header: "Quote",
      sortKey: "number",
      cell: (row) => (
        <span className="flex min-w-0 items-center gap-2">
          <IconTile size="sm" className="size-6">
            <HugeiconsIcon
              icon={FileDollarIcon}
              aria-hidden="true"
              className="size-4"
            />
          </IconTile>
          <Button
            type="button"
            variant="link"
            size="text-link"
            className="whitespace-nowrap"
            aria-label={`Show ${row.work_number}`}
            onClick={() => onOpen(row)}
          >
            <bdi>{row.work_number}</bdi>
          </Button>
        </span>
      ),
    },
    customer: {
      id: "customer",
      header: "Customer",
      sortKey: "customer",
      hideable: true,
      cell: (row) => <TextCell value={salesWorkPartyName(row)} />,
    },
    type: {
      id: "type",
      header: "Type",
      hideable: true,
      hideOnMobile: true,
      cell: (row) => kindLabel(row.kind),
    },
    status: {
      id: "status",
      header: "Status",
      kind: "status",
      hideable: true,
      cell: (row) => (
        <QuoteStatusDot
          status={row.status}
          revisionState={row.quote_state}
          expired={quoteExpired(row)}
        />
      ),
    },
    created: {
      id: "created",
      header: "Created",
      hideable: true,
      hideOnMobile: true,
      cell: (row) => formatQuoteDay(row.created_at),
    },
    expires: {
      id: "expires",
      header: "Valid until",
      sortKey: "expires",
      hideable: true,
      hideOnMobile: true,
      cell: (row) => formatQuoteDay(row.expires_at),
    },
    updated: {
      id: "updated",
      header: "Last change",
      sortKey: "date",
      hideable: true,
      hideOnMobile: true,
      cell: (row) => formatQuoteDay(row.updated_at),
    },
    total: {
      id: "total",
      header: "Total",
      sortKey: "total",
      numeric: true,
      cell: (row) => <MoneyText value={row.total} />,
    },
  }
}
