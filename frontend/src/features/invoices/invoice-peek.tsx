import { useEffect, useRef, useState, type ReactNode } from "react"
import type { StartReturn } from "./invoice-actions"
import { useQuery } from "@tanstack/react-query"
import { useLocation, useNavigate } from "@tanstack/react-router"
import { HugeiconsIcon } from "@hugeicons/react"
import {
  ArrowTurnBackwardIcon,
  Invoice01Icon,
} from "@hugeicons/core-free-icons"

import {
  DatabasePageTitle,
  DatabasePeek,
  DatabaseProperties,
} from "@/components/database/database-page"
import { useDatabasePeekExit } from "@/components/database/use-database-peek-exit"
import { useDatabaseViews } from "@/components/database/use-database-views"
import { IconTile } from "@/components/icon-tile"
import {
  DiscardChangesDialog,
  LeaveGuardDialog,
} from "@/components/leave-guard-dialog"
import { ErrorAlert, QueryGate } from "@/components/query-state"
import { StaleRecordAlert } from "@/components/record-page"
import { useOpenRecordPage } from "@/components/record-page-model"
import type {
  SheetLayout,
  SheetLayoutChoice,
} from "@/components/record-sheet-model"
import { RecordActionsMenu } from "@/features/sales-documents/record-actions-menu"
import { useLeaveGuard } from "@/hooks/use-leave-guard"
import { fetchDocument } from "@/lib/api"
import { isNotFound } from "@/lib/http"
import { keys } from "@/lib/query-keys"
import type { DocumentSummary, DocumentView } from "@/lib/types"

import {
  DEFAULT_INVOICE_VIEWS,
  INVOICE_VIEWS_STORAGE_KEY,
  invoiceColumns,
  invoiceRowOf,
} from "./invoice-database"
import {
  correctionChanged,
  useCorrection,
  usePanelPayment,
  usePanelUi,
  type PanelUiControl,
} from "./invoice-panel-model"
import {
  InvoiceActionChips,
  InvoiceDialogs,
  InvoiceFooter,
  InvoiceMoreItems,
  InvoiceSections,
} from "./invoice-side-panel"
import { invoiceStepState } from "./invoice-register-step"
import { useDuplicateInvoiceDraft } from "./use-duplicate-invoice"

/** The search values that keep a record open, compared as one string. */
function openRecordsOf(search: object): string {
  const values = search as Readonly<Record<string, unknown>>
  return JSON.stringify([values.invoice ?? null, values.customer ?? null])
}

/** "invoice" or "return". */
function invoiceNoun(docType: string | undefined) {
  return docType === "sale_return" ? "return" : "invoice"
}

/**
 * The Invoices side peek (`invoice=<id>`), the shared database peek
 * (DESIGN.md "Database views") as the customer's: the number, the one-tap
 * action chips, the register's columns as properties, then Details,
 * Preview, Items and Activity. Its ⋯ menu holds the document's other
 * actions and can switch to the full page (`/documents/<id>`), which the
 * viewer's choice (`sheetLayout`, read once by the register) then opens
 * instead. A posted document's figures change only through its actions;
 * the owner's correction of an untouched invoice's customer, dates,
 * reference and notes saves or cancels under the sections, and closing or
 * leaving with it unsaved asks first. Each opening, and each other
 * document, is a new visit, so an edit discarded on close never comes back.
 */
export function InvoicePeek({
  documentId,
  row,
  sheetLayout,
  onStartReturn,
  ids,
  onSwitch,
  onClose,
}: {
  documentId: string | undefined
  /** The register row when it is loaded: shows at once, before the fetch. */
  row: DocumentSummary | undefined
  /** The register's Drawer or Full page choice. */
  sheetLayout: SheetLayoutChoice
  /** Opens the return sheet for the invoice; null when returns are not allowed. */
  onStartReturn: StartReturn | null
  /** The rows the register's view shows, for previous and next. */
  ids?: readonly string[]
  onSwitch?: (documentId: string) => void
  onClose: () => void
}) {
  const navigate = useNavigate()
  // The Full page choice opens the record's own page instead of the peek.
  const openPage = sheetLayout.fullPage ? documentId : undefined
  useOpenRecordPage(openPage, {
    leaveRegister: () =>
      void navigate({
        from: "/invoices/",
        to: "/invoices",
        search: (previous) => ({ ...previous, invoice: undefined }),
        replace: true,
      }),
    openPage: (id) =>
      void navigate({
        to: "/documents/$documentId",
        params: { documentId: id },
        state: invoiceStepState(ids),
      }),
  })
  const open = Boolean(documentId)
  // The closing peek keeps the last document on screen while it slides
  // away. Each opening, and each other document, is a new visit.
  const [last, setLast] = useState({ documentId, row, open, visit: 0 })
  if (
    open !== last.open ||
    (documentId && (documentId !== last.documentId || row !== last.row))
  ) {
    const newVisit =
      Boolean(documentId) && (!last.open || documentId !== last.documentId)
    setLast({
      documentId: documentId ?? last.documentId,
      row: documentId ? row : last.row,
      open,
      visit: newVisit ? last.visit + 1 : last.visit,
    })
  }
  const shownId = documentId ?? last.documentId
  const shownRow = documentId ? row : last.row
  const exit = useDatabasePeekExit(open && !openPage)
  const document = useQuery({
    queryKey: keys.document(shownId ?? ""),
    queryFn: () => fetchDocument(shownId ?? ""),
    enabled: Boolean(shownId) && !openPage,
  })
  const correction = useCorrection(shownId, last.visit)
  const panel = usePanelUi(shownId, last.visit)
  const payment = usePanelPayment(shownId ?? "", shownRow, document.data)
  const dirty =
    open && !openPage && correctionChanged(correction, document.data)
  // Leaving with the owner's edit unsaved asks first, as the full page
  // does. The peek's own close and switch ask in `leave` first; anything else
  // that changes the page or the record the URL keeps open (browser Back
  // dropping `?invoice=`, or `?customer=` when it opened over a customer)
  // asks here.
  const pathname = useLocation({ select: (location) => location.pathname })
  const openRecords = useLocation({
    select: (location) => openRecordsOf(location.search),
  })
  const discarded = useRef(false)
  useEffect(() => {
    if (!dirty) discarded.current = false
  }, [dirty])
  const leaveGuard = useLeaveGuard({
    when: dirty,
    allows: (nextPathname, next) =>
      discarded.current ||
      (nextPathname === pathname && openRecordsOf(next.search) === openRecords),
  })
  const [pendingLeave, setPendingLeave] = useState<(() => void) | null>(null)
  function leave(then: () => void) {
    if (dirty) setPendingLeave(() => then)
    else then()
  }

  if (!exit.shown || openPage || !shownId) return null
  const docType = shownRow?.doc_type ?? document.data?.doc_type
  const noun = invoiceNoun(docType)
  const number = shownRow?.doc_number ?? document.data?.doc_number
  const summary = document.data
    ? invoiceRowOf(document.data, payment, shownRow)
    : shownRow
  return (
    <>
      <DatabasePeek
        label={`${number ?? (noun === "return" ? "Return" : "Invoice")}, ${noun} page`}
        noun={noun}
        ids={ids}
        currentId={shownId}
        onSwitch={onSwitch ? (next) => leave(() => onSwitch(next)) : undefined}
        onClose={() => leave(onClose)}
        closing={exit.closing}
        unsaved={dirty ? "You have unsaved changes." : undefined}
        footer={
          summary && (correction.draft || docType === "sale") ? (
            <InvoiceFooter
              documentId={shownId}
              row={shownRow}
              correction={correction}
            />
          ) : null
        }
        actions={
          <InvoiceActionsMenu
            place="peek"
            documentId={shownId}
            row={shownRow}
            view={document.data}
            panel={panel}
            onStartReturn={onStartReturn}
            layout={sheetLayout.layout}
            showLayout={sheetLayout.showMenu}
            onLayoutChange={sheetLayout.setLayout}
          />
        }
      >
        {!summary && isNotFound(document.error) ? (
          // A record the shop does not have cannot appear by trying again.
          <ErrorAlert
            error={document.error}
            title={noun === "return" ? "Return not found" : "Invoice not found"}
            recovery={`This ${noun} could not be found. Search for it in Invoices.`}
          />
        ) : (
          <QueryGate
            isPending={!summary && document.isPending}
            error={summary ? null : document.error}
            onRetry={() => void document.refetch()}
            isRetrying={document.isFetching}
            recovery={`This ${noun} could not be loaded. Check the connection and try again.`}
          >
            {summary ? (
              <InvoiceRecordBody
                key={`${shownId}-${last.visit}`}
                documentId={shownId}
                row={summary}
                chipRow={shownRow}
                panel={panel}
                stale={<StaleRecordAlert query={document} noun={noun} />}
                sections={
                  <InvoiceSections
                    documentId={shownId}
                    row={shownRow}
                    correction={correction}
                    panel={panel}
                    layout="sheet"
                  />
                }
              />
            ) : null}
          </QueryGate>
        )}
      </DatabasePeek>
      <InvoiceDialogs
        documentId={shownId}
        row={shownRow}
        dialog={open ? panel.ui.dialog : null}
        onClose={() => panel.update({ dialog: null })}
      />
      <DiscardChangesDialog
        open={pendingLeave !== null}
        onKeepEditing={() => setPendingLeave(null)}
        onDiscard={() => {
          const then = pendingLeave
          setPendingLeave(null)
          // The edit is already discarded, so its navigation goes through.
          discarded.current = true
          correction.cancel()
          then?.()
        }}
        description="Your unsaved changes will be cleared."
      />
      <LeaveGuardDialog guard={leaveGuard} />
    </>
  )
}

/**
 * The invoice's ⋯ menu in the peek's bar or on the full page's header
 * band: the Drawer or Full page choice, then the document's More items.
 */
export function InvoiceActionsMenu({
  place,
  documentId,
  row,
  view,
  panel,
  onStartReturn,
  layout,
  showLayout,
  onLayoutChange,
}: {
  place: "peek" | "page"
  documentId: string
  row: DocumentSummary | undefined
  view: DocumentView | undefined
  panel: PanelUiControl
  onStartReturn: StartReturn | null
  layout: SheetLayout
  showLayout: boolean
  onLayoutChange: (layout: SheetLayout) => void
}) {
  // Kept outside the menu, so a duplicate still opens its draft once the
  // menu has closed.
  const duplicate = useDuplicateInvoiceDraft()
  const number = row?.doc_number ?? view?.doc_number
  const noun = invoiceNoun(row?.doc_type ?? view?.doc_type)
  return (
    <RecordActionsMenu
      label={number ? `More for ${number}` : `More ${noun} actions`}
      place={place}
      layout={layout}
      showLayout={showLayout}
      onLayoutChange={onLayoutChange}
    >
      <InvoiceMoreItems
        documentId={documentId}
        row={row}
        panel={panel}
        duplicate={duplicate}
        onStartReturn={onStartReturn}
        openPage={place === "peek"}
      />
    </RecordActionsMenu>
  )
}

/** The register's columns as the record's properties, in the open view's order. */
function InvoiceProperties({ row }: { row: DocumentSummary }) {
  const views = useDatabaseViews(
    INVOICE_VIEWS_STORAGE_KEY,
    DEFAULT_INVOICE_VIEWS,
    "payment"
  )
  const returns = row.doc_type === "sale_return"
  return (
    <DatabaseProperties
      row={row}
      columns={invoiceColumns(returns)}
      views={views}
      label={returns ? "Return properties" : "Invoice properties"}
      idPrefix={`invoice-${row.id}`}
    />
  )
}

/**
 * The document's page, like a Notion database page: its tile and number
 * (read only: numbering is the server's), the one-tap actions, the
 * properties, what the page adds (notices, details), the sections and the
 * footer (Print / PDF, or Save changes while the owner corrects). The peek
 * shows it whole; the full page leaves the sections to its aside.
 */
export function InvoiceRecordBody({
  documentId,
  row,
  chipRow,
  panel,
  stale,
  chipRows = false,
  sections,
  footer,
  children,
}: {
  documentId: string
  /** The row the properties show. */
  row: DocumentSummary
  /** The register row, when there is one: the chips read payment from it. */
  chipRow: DocumentSummary | undefined
  panel: PanelUiControl
  stale: ReactNode
  /** The full page's chips wrap in rows. */
  chipRows?: boolean
  /** Left out on the full page, which shows them beside the page. */
  sections?: ReactNode
  footer?: ReactNode
  children?: ReactNode
}) {
  const returns = row.doc_type === "sale_return"
  return (
    <div className="flex min-w-0 flex-col gap-6">
      {stale}
      <div className="flex flex-col gap-4">
        <DatabasePageTitle
          leading={
            <IconTile size="hero">
              <HugeiconsIcon
                icon={returns ? ArrowTurnBackwardIcon : Invoice01Icon}
                aria-hidden="true"
              />
            </IconTile>
          }
          value={row.doc_number}
          label={returns ? "Return number" : "Invoice number"}
        />
        <div className="ps-6">
          <InvoiceActionChips
            documentId={documentId}
            row={chipRow}
            rows={chipRows}
            onOpen={(dialog) => panel.update({ dialog })}
          />
        </div>
        <InvoiceProperties row={row} />
      </div>
      {children}
      {sections}
      {footer}
    </div>
  )
}
