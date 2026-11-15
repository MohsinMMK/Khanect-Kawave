import { useState, type ReactNode } from "react"
import { useQuery } from "@tanstack/react-query"
import { useNavigate } from "@tanstack/react-router"
import { HugeiconsIcon } from "@hugeicons/react"
import { FileDollarIcon } from "@hugeicons/core-free-icons"

import {
  DatabasePageTitle,
  DatabasePeek,
  DatabaseProperties,
} from "@/components/database/database-page"
import { useDatabasePeekExit } from "@/components/database/use-database-peek-exit"
import { useDatabaseViews } from "@/components/database/use-database-views"
import { IconTile } from "@/components/icon-tile"
import { ErrorAlert, QueryGate } from "@/components/query-state"
import { StaleRecordAlert } from "@/components/record-page"
import { useOpenRecordPage } from "@/components/record-page-model"
import type {
  SheetLayout,
  SheetLayoutChoice,
} from "@/components/record-sheet-model"
import { RecordActionsMenu } from "@/features/sales-documents/record-actions-menu"
import { fetchSalesWorkItem } from "@/lib/api"
import { isNotFound } from "@/lib/http"
import { keys } from "@/lib/query-keys"
import type { SalesWorkItem, SalesWorkSummary } from "@/lib/types"

import {
  DEFAULT_QUOTE_VIEWS,
  QUOTE_VIEWS_STORAGE_KEY,
  quoteColumns,
  quoteRowOf,
} from "./quote-database"
import { kindLabel } from "./quote-lines"
import { QuoteRecordDialogs } from "./quote-record-dialogs"
import { QuoteAlerts, QuoteSections } from "./quote-record-parts"
import { QuoteActionChips, QuoteMoreItems } from "./quote-side-panel"
import {
  useQuoteRecordActions,
  type QuoteRecordActions,
} from "./use-quote-record-actions"

/** A quote's word: "quote", "sales order" or "held sale". */
function quoteNoun(
  row: SalesWorkSummary | undefined,
  work: SalesWorkItem | undefined
) {
  const kind = row?.kind ?? work?.kind
  return kind ? kindLabel(kind).toLocaleLowerCase() : "quote"
}

/**
 * The Quotes side peek (`quote=<id>`), the shared database peek (DESIGN.md
 * "Database views") as the customer's: the number, the one-tap action
 * chips, the register's columns as properties, then the sections. Its ⋯
 * menu holds the record's other actions and can switch to the full page
 * (`/quotes/<id>`), which the viewer's choice (`sheetLayout`, read once by
 * the register) then opens instead. A saved quote's figures and status
 * change only through its actions, so nothing here edits in place.
 */
export function QuotePeek({
  workId,
  row,
  sheetLayout,
  ids,
  onSwitch,
  onClose,
}: {
  workId: string | undefined
  /** The register row when it is loaded: shows at once, before the fetch. */
  row: SalesWorkSummary | undefined
  sheetLayout: SheetLayoutChoice
  /** The rows the register's view shows, for previous and next. */
  ids?: readonly string[]
  onSwitch?: (workId: string) => void
  onClose: () => void
}) {
  const navigate = useNavigate()
  // The Full page choice opens the record's own page instead of the peek.
  const openPage = sheetLayout.fullPage ? workId : undefined
  useOpenRecordPage(openPage, {
    leaveRegister: () =>
      void navigate({
        from: "/quotes/",
        to: "/quotes",
        search: (previous) => ({ ...previous, quote: undefined }),
        replace: true,
      }),
    openPage: (id) =>
      void navigate({ to: "/quotes/$workId", params: { workId: id } }),
  })
  // The closing peek keeps the last quote on screen while it slides away.
  const [last, setLast] = useState({ workId, row })
  if (workId && (workId !== last.workId || row !== last.row)) {
    setLast({ workId, row })
  }
  const shownId = workId ?? last.workId
  const shownRow = workId ? row : last.row
  const exit = useDatabasePeekExit(Boolean(workId) && !openPage)
  const work = useQuery({
    queryKey: keys.salesWorkItem(shownId ?? ""),
    queryFn: () => fetchSalesWorkItem(shownId ?? ""),
    enabled: Boolean(shownId) && !openPage,
  })
  const actions = useQuoteRecordActions(shownId ?? "", work.data)
  // Another quote starts with no dialog open.
  const [actionsFor, setActionsFor] = useState(shownId)
  if (shownId !== actionsFor) {
    setActionsFor(shownId)
    actions.setDialog(null)
    actions.setCommandAction(null)
    actions.setNotice("")
    actions.setReloadError(null)
  }

  if (!exit.shown || openPage || !shownId) return null
  const noun = quoteNoun(shownRow, work.data)
  const number = shownRow?.work_number ?? work.data?.work_number
  const summary = work.data
    ? quoteRowOf(work.data, actions.quote, shownRow)
    : shownRow
  return (
    <>
      <DatabasePeek
        label={`${number ?? kindLabel(shownRow?.kind ?? "quotation")}, ${noun} page`}
        noun={noun}
        ids={ids}
        currentId={shownId}
        onSwitch={onSwitch}
        onClose={onClose}
        closing={exit.closing}
        editedAt={work.data?.updated_at ?? shownRow?.updated_at}
        actions={
          <QuoteActionsMenu
            place="peek"
            workId={shownId}
            row={shownRow}
            work={work.data}
            actions={actions}
            layout={sheetLayout.layout}
            showLayout={sheetLayout.showMenu}
            onLayoutChange={sheetLayout.setLayout}
          />
        }
      >
        {!summary && isNotFound(work.error) ? (
          // A record the shop does not have cannot appear by trying again.
          <ErrorAlert
            error={work.error}
            title="Quote not found"
            recovery="This quote could not be found. Search for it in Quotes."
          />
        ) : (
          <QueryGate
            isPending={!summary && work.isPending}
            error={summary ? null : work.error}
            onRetry={() => void work.refetch()}
            isRetrying={work.isFetching}
            recovery={`This ${noun} could not be loaded. Check the connection and try again.`}
          >
            {summary ? (
              <QuoteRecordBody
                key={shownId}
                workId={shownId}
                row={summary}
                work={work.data}
                actions={actions}
                stale={<StaleRecordAlert query={work} noun={noun} />}
                sections={
                  <QuoteSections
                    row={summary}
                    work={work}
                    actions={actions}
                    layout="sheet"
                  />
                }
              >
                <QuoteAlerts work={work.data} actions={actions} />
              </QuoteRecordBody>
            ) : null}
          </QueryGate>
        )}
      </DatabasePeek>
      {work.data && workId && !openPage ? (
        <QuoteRecordDialogs work={work.data} actions={actions} />
      ) : null}
    </>
  )
}

/**
 * The quote's ⋯ menu in the peek's bar or on the full page's header band:
 * the Drawer or Full page choice, then the record's More items.
 */
export function QuoteActionsMenu({
  place,
  workId,
  row,
  work,
  actions,
  layout,
  showLayout,
  onLayoutChange,
}: {
  place: "peek" | "page"
  workId: string
  row: SalesWorkSummary | undefined
  work: SalesWorkItem | undefined
  actions: QuoteRecordActions
  layout: SheetLayout
  showLayout: boolean
  onLayoutChange: (layout: SheetLayout) => void
}) {
  const number = row?.work_number ?? work?.work_number
  return (
    <RecordActionsMenu
      label={
        number ? `More for ${number}` : `More ${quoteNoun(row, work)} actions`
      }
      place={place}
      layout={layout}
      showLayout={showLayout}
      onLayoutChange={onLayoutChange}
    >
      <QuoteMoreItems
        workId={workId}
        row={row}
        work={work}
        actions={actions}
        openPage={place === "peek"}
      />
    </RecordActionsMenu>
  )
}

/** The register's columns as the record's properties, in the open view's order. */
function QuoteProperties({ row }: { row: SalesWorkSummary }) {
  const views = useDatabaseViews(
    QUOTE_VIEWS_STORAGE_KEY,
    DEFAULT_QUOTE_VIEWS,
    "status"
  )
  const columns = quoteColumns()
  return (
    <DatabaseProperties
      row={row}
      columns={columns}
      views={views}
      label={`${kindLabel(row.kind)} properties`}
      idPrefix={`quote-${row.id}`}
    />
  )
}

/**
 * The record's page, like a Notion database page: the kind's tile and the
 * number (read only: numbering is the server's), the one-tap actions, the
 * properties, what the page adds (alerts, details) and the sections. The
 * peek shows it whole; the full page leaves the sections to its aside.
 */
export function QuoteRecordBody({
  workId,
  row,
  work,
  actions,
  stale,
  chipRows = false,
  sections,
  children,
}: {
  workId: string
  row: SalesWorkSummary
  work: SalesWorkItem | undefined
  actions: QuoteRecordActions
  stale: ReactNode
  /** The full page's chips wrap in rows. */
  chipRows?: boolean
  /** Left out on the full page, which shows them beside the page. */
  sections?: ReactNode
  children?: ReactNode
}) {
  return (
    <div className="flex min-w-0 flex-col gap-6">
      {stale}
      <div className="flex flex-col gap-4">
        <DatabasePageTitle
          leading={
            <IconTile size="hero">
              <HugeiconsIcon icon={FileDollarIcon} aria-hidden="true" />
            </IconTile>
          }
          value={row.work_number}
          label={`${kindLabel(row.kind)} number`}
        />
        <div className="ps-6">
          <QuoteActionChips
            workId={workId}
            row={row}
            work={work}
            actions={actions}
            rows={chipRows}
          />
        </div>
        <QuoteProperties row={row} />
      </div>
      {children}
      {sections}
    </div>
  )
}
