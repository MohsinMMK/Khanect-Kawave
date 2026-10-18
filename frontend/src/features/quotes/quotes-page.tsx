import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import type { ReactNode } from "react"
import { Link } from "@tanstack/react-router"
import { HugeiconsIcon } from "@hugeicons/react"
import { InboxIcon, FileDollarIcon } from "@hugeicons/core-free-icons"

import { AppSelect } from "@/components/app-select"
import { DocumentActionsMenu } from "@/components/document-actions-menu"
import { QuoteStatusBadge } from "@/components/document-status-badges"
import { LoadMoreRecords } from "@/components/load-more-records"
import { MoneyText } from "@/components/money-text"
import { QueryGate } from "@/components/query-state"
import {
  RecordsTable,
  type RecordsTableColumn,
} from "@/components/records-table"
import {
  RegisterDisplayMenu,
  RegisterViewTabs,
} from "@/components/register-view-controls"
import {
  nextRegisterSort,
  registerTableSort,
  useHiddenColumns,
  useRegisterTabs,
} from "@/components/register-view-state"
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
import { viewCustomerLink } from "@/features/invoices/invoice-links"
import { useRegisterRow } from "@/features/sales-documents/use-register-row"
import type { DocumentActionGroup } from "@/lib/document-actions"
import { businessQueryKey } from "@/lib/session-runtime"
import type {
  SalesWorkPage,
  SalesWorkSortKey,
  SalesWorkSummary,
} from "@/lib/types"
import {
  quoteSubjectDuplicateReason,
  useDuplicateQuote,
} from "./quote-duplicate"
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
import { QuoteSidePanel, type QuotePanelSubject } from "./quote-side-panel"
import {
  DEFAULT_QUOTE_TABS,
  OPTIONAL_QUOTE_COLUMNS,
  QUOTE_COLUMNS_STORAGE_KEY,
  QUOTE_SORT_OPTIONS,
  QUOTE_TABS_STORAGE_KEY,
  QUOTE_VIEWS,
  type OptionalQuoteColumn,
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
  const [hiddenColumns, toggleColumn] = useHiddenColumns(
    QUOTE_COLUMNS_STORAGE_KEY,
    OPTIONAL_QUOTE_COLUMNS
  )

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
  const duplicate = useDuplicateQuote()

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
  const openRow = useCallback(
    (row: SalesWorkSummary) => {
      setOpenedRow(row)
      onSearchChange({ quote: row.id })
    },
    [onSearchChange]
  )
  const actionsFor = useCallback(
    (row: QuotePanelSubject) =>
      rowActions(row, duplicate.duplicate, duplicate.pending),
    [duplicate.duplicate, duplicate.pending]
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

  const viewProps: QuoteViewProps = {
    query: { settledSearch, kind, sort },
    stage,
    totals: totals.data,
    selectedId: search.quote,
    onOpen: openRow,
    onSortChange: (next) =>
      onSearchChange({
        sort: next === DEFAULT_QUOTE_SORT ? undefined : next,
      }),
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
              <RegisterDisplayMenu
                sort={sort}
                options={QUOTE_SORT_OPTIONS}
                onSortChange={(next) =>
                  onSearchChange({
                    sort: next === DEFAULT_QUOTE_SORT ? undefined : next,
                  })
                }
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
          {kind === "held_cart" ? (
            <p className="text-sm text-muted-foreground" role="status">
              Older held sales are kept here. New ones are in New sale › Held.
            </p>
          ) : null}
          <QuoteViewContent
            view={view}
            viewProps={viewProps}
            hiddenColumns={hiddenColumns}
            actionsFor={actionsFor}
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
        actionsFor={actionsFor}
        onClose={() => onSearchChange({ quote: undefined })}
      />
    </div>
  )
}

/** Renders the active view; one case per view. */
function QuoteViewContent({
  view,
  viewProps,
  hiddenColumns,
  actionsFor,
  totals,
  filtered,
  onClearFilters,
  onShowStage,
}: {
  view: QuoteView
  viewProps: QuoteViewProps
  hiddenColumns: readonly OptionalQuoteColumn[]
  actionsFor: (row: QuotePanelSubject) => DocumentActionGroup[]
  totals: ReturnType<typeof useQuoteTotals>
  filtered: boolean
  onClearFilters: () => void
  onShowStage: (stage: QuoteStage) => void
}) {
  const columns = useMemo(
    () =>
      quoteColumns(actionsFor, viewProps.onOpen).filter(
        (column) => !hiddenColumns.includes(column.id as OptionalQuoteColumn)
      ),
    [actionsFor, viewProps.onOpen, hiddenColumns]
  )
  const empty = (
    <QuotesEmpty filtered={filtered} onClearFilters={onClearFilters} />
  )
  switch (view) {
    case "list":
      return <QuoteList {...viewProps} columns={columns} empty={empty} />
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
  onSortChange,
}: QuoteViewProps & {
  columns: RecordsTableColumn<SalesWorkSummary>[]
  empty: ReactNode
}) {
  const { pages, rows, hasMore } = useQuotePages({
    ...query,
    stage: stage ? quoteStageDefinition(stage).server : undefined,
    limit: QUOTE_PAGE_SIZE,
  })
  return (
    <QueryGate
      isPending={pages.isPending}
      error={pages.isFetchNextPageError ? null : pages.error}
      onRetry={() => void pages.refetch()}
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
          sort={registerTableSort(query.sort)}
          onSortChange={
            onSortChange
              ? (key) =>
                  onSortChange(
                    nextRegisterSort(
                      query.sort,
                      key as SalesWorkSortKey,
                      QUOTE_SORT_OPTIONS
                    )
                  )
              : undefined
          }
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
            ? "Try another number, customer, type or stage. Held sales are in New sale › Held."
            : "Quotes you save appear here. Nothing is reserved or recorded until you invoice. Held sales are in New sale › Held."}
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

function rowActions(
  row: QuotePanelSubject,
  onDuplicate: (id: string) => void,
  duplicating: boolean
): DocumentActionGroup[] {
  const noun = kindLabel(row.kind).toLocaleLowerCase()
  const duplicateReason = quoteSubjectDuplicateReason(row)
  return [
    {
      id: "record",
      actions: [
        {
          id: "open",
          label: `Open ${noun}`,
          link: <Link to="/quotes/$workId" params={{ workId: row.id }} />,
        },
        {
          id: "view-customer",
          label: "View customer",
          link: row.party_id ? (
            <Link {...viewCustomerLink(row.party_id)} />
          ) : undefined,
          disabledReason: row.party_id
            ? undefined
            : "Walk-in customer has no profile",
        },
      ],
    },
    {
      id: "copy",
      actions: [
        {
          id: "duplicate",
          label: "Duplicate quote",
          disabledReason:
            duplicateReason ?? (duplicating ? "Creating the copy…" : undefined),
          onSelect: () => onDuplicate(row.id),
        },
      ],
    },
  ]
}

function quoteColumns(
  actionsFor: (row: QuotePanelSubject) => DocumentActionGroup[],
  /** Shows the row in the side panel. */
  onOpen: (row: SalesWorkSummary) => void
): RecordsTableColumn<SalesWorkSummary>[] {
  return [
    // One line per record at every width, as on Invoices: narrower screens
    // drop columns, the table scrolls sideways when it still does not fit,
    // and the side panel holds the rest.
    {
      id: "number",
      header: "Quote",
      sortKey: "number",
      cell: (row) => (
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
      ),
    },
    {
      id: "customer",
      header: "Customer",
      sortKey: "customer",
      cell: (row) => <span dir="auto">{salesWorkPartyName(row)}</span>,
    },
    {
      id: "type",
      header: "Type",
      hideOnMobile: true,
      hideBelowWide: true,
      cell: (row) => kindLabel(row.kind),
    },
    {
      id: "status",
      header: "Status",
      kind: "status",
      cell: (row) => (
        <QuoteStatusBadge
          status={row.status}
          revisionState={row.quote_state}
          expired={quoteExpired(row)}
        />
      ),
    },
    {
      id: "created",
      header: "Created",
      hideOnMobile: true,
      hideBelowWide: true,
      cell: (row) => formatQuoteDay(row.created_at),
    },
    {
      id: "expires",
      header: "Valid until",
      sortKey: "expires",
      hideOnMobile: true,
      cell: (row) => formatQuoteDay(row.expires_at),
    },
    {
      id: "updated",
      header: "Last change",
      sortKey: "date",
      hideOnMobile: true,
      cell: (row) => formatQuoteDay(row.updated_at),
    },
    {
      id: "total",
      header: "Total",
      sortKey: "total",
      numeric: true,
      cell: (row) => <MoneyText value={row.total} />,
    },
    {
      id: "actions",
      header: "Actions",
      kind: "actions",
      hideOnMobile: true,
      cell: (row) => (
        <DocumentActionsMenu
          trigger="row"
          label={`Actions for ${row.work_number}`}
          groups={actionsFor(row)}
        />
      ),
    },
  ]
}
