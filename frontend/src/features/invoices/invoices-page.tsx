import { useCallback, useMemo, useState } from "react"
import { useQueryClient } from "@tanstack/react-query"
import { Link, useNavigate } from "@tanstack/react-router"
import { Calendar03Icon, Invoice01Icon } from "@hugeicons/core-free-icons"

import { customLanes } from "@/components/database/database-custom-properties"
import type { DatabaseRowDetail } from "@/components/database/database-model"
import { DatabaseRegisterPage } from "@/components/database/database-register-page"
import type {
  DatabaseRecordSlot,
  DatabaseRegisterPlace,
} from "@/components/database/use-database-register-page"
import { HeldByAddress } from "@/components/held-by-address"
import { useRegisterRow } from "@/features/sales-documents/use-register-row"
import { useAuth } from "@/lib/auth"
import { can } from "@/lib/permissions"
import { businessQueryKey } from "@/lib/session-runtime"
import type { DocumentPage, DocumentSummary } from "@/lib/types"

import {
  DEFAULT_INVOICE_VIEWS,
  INVOICE_VIEWS_STORAGE_KEY,
  PAYMENT_LANE_EMPTY,
  invoiceFace,
  invoiceFilters,
  invoiceGroups,
  invoicePassesRules,
  invoiceQueryOf,
  invoiceRowLabel,
} from "./invoice-database"
import { InvoiceDraftsList } from "./invoice-drafts-list"
import { invoiceDraftsLink, newInvoiceLink } from "./invoice-links"
import { useInvoiceMoreActions } from "./invoice-more-actions"
import { INVOICE_LAYOUT_STORAGE_KEY } from "./invoice-panel-model"
import type { PayableInvoice } from "./invoice-payment"
import { InvoicePaymentSheet } from "./invoice-payment-sheet"
import { InvoicePeek } from "./invoice-peek"
import {
  fetchInvoicePage,
  invoicePagesKey,
  type InvoiceQuery,
} from "./invoice-register-source"
import {
  invoiceInView,
  invoicesEmptyWords,
  paymentStateOf,
  returnsView,
  scopeDefinition,
} from "./invoice-register-words"
import { InvoiceFigures, InvoiceTotals } from "./invoice-register-summary"
import {
  applyInvoiceTab,
  invoiceStatusTabs,
  useInvoiceTabCounts,
  type InvoiceRegisterSummary,
  type InvoiceTab,
} from "./invoice-register-tabs"
import { InvoiceLinesDetail } from "./invoice-row-details"
import { NewInvoiceDialog } from "./new-invoice-dialog"
import { invoicePaymentFilters, type InvoicesSearch } from "./invoice-search"
import type { StartReturn } from "./invoice-actions"
import { SaleReturnSheet } from "./sale-return-sheet"

/** The view an old `view=` link asks for; Drafts stays a page of its own. */
const LEGACY_VIEWS: Record<
  Exclude<NonNullable<InvoicesSearch["view"]>, "drafts">,
  string
> = {
  list: "list",
  board: "board",
  cards: "list",
  grouped: "all",
  overview: "all",
  returns: "returns",
}

const invoiceId = (row: DocumentSummary) => row.id
/**
 * An invoice or return row unfolds to its item lines, read-only. Discount
 * (account) lines stay in the totals, as on the paper, so the unfolded
 * table shows exactly the lines `item_count` counts.
 */
const INVOICE_LINES_DETAIL: DatabaseRowDetail<DocumentSummary> = {
  noun: ["line", "lines"],
  has: (row) => row.item_count > 0,
  count: (row) => row.item_count,
  render: (row) => <InvoiceLinesDetail documentId={row.id} />,
}
const invoiceReversed = (row: DocumentSummary) =>
  row.reversed || row.status === "reversed"
/** The legacy view an old link names, unless it is Drafts. */
function legacyViewOf(search: InvoicesSearch) {
  return search.view && search.view !== "drafts"
    ? LEGACY_VIEWS[search.view]
    : undefined
}

/** The payment and date filters an old link asks for. */
function legacyFiltersOf(search: InvoicesSearch) {
  const filters: Record<string, string[]> = {}
  const payment = invoicePaymentFilters({ payment: search.payment })
  // Returns have no payment state.
  if (payment.length && legacyViewOf(search) !== "returns")
    filters.payment = payment
  if (search.date) filters.date = [search.date]
  return filters
}

/**
 * `/invoices`: saved sales invoices and returns on the shared database page
 * (`DatabaseRegisterPage`). Saved views keep their Type, Payment and Date
 * filters, sort, grouping and columns in this browser; the server filters,
 * sorts and searches (`q`). A saved document changes only through its
 * actions, so its cells only show; staff who take customer payments can
 * drop an owed card on the Payment board's Paid lane to take its payment.
 * A row opens the document in the side peek (`invoice=<id>`), or its full
 * page at `/documents/<id>`; New opens the invoice composer; `returnFor`
 * opens the guided return for that invoice. Open drafts are a register of
 * their own (`view=drafts`). An old `view=`, `payment=` or `date=` link
 * opens the matching view once.
 *
 * On its own page (not a Till tab) the register adds the summary (owner
 * decision, 12 Dec 2026): the search in the title band, status tabs with
 * counts (All, Drafts, Sent, Overdue, Paid, Upcoming; `status=`, Drafts
 * being `view=drafts`), four figures, row numbers and the totals line.
 * Returns views keep their view tabs and leave the summary out.
 */
export function InvoicesPage({
  search,
  onSearchChange,
  place,
}: {
  search: InvoicesSearch
  /** Writes changed register state to the URL, replacing history. */
  onSearchChange: (patch: Partial<InvoicesSearch>) => void
  /** Shown as one of another page's tabs (the Till). */
  place?: DatabaseRegisterPlace
}) {
  const { user } = useAuth()
  // A `returnFor` link opens the return only for people who may take returns.
  const canReturn = can(user, "sale_return")
  const drafts = search.view === "drafts"
  const tab: InvoiceTab = drafts ? "drafts" : (search.status ?? "all")
  const counts = useInvoiceTabCounts(search.q ?? "", !place)
  // On its own page New opens the three-step New invoice; a Till tab
  // goes straight to the editor.
  const [newOpen, setNewOpen] = useState(false)
  const onNew = place ? undefined : () => setNewOpen(true)
  const summary = place
    ? undefined
    : {
        statusTabs: invoiceStatusTabs(counts.data, tab, (next: InvoiceTab) =>
          onSearchChange({
            view: next === "drafts" ? "drafts" : undefined,
            status: next === "drafts" || next === "all" ? undefined : next,
            invoice: undefined,
          })
        ),
        figures: <InvoiceFigures />,
      }
  const startReturn = useMemo(
    () =>
      canReturn
        ? (documentId: string, exchange?: boolean) =>
            onSearchChange({
              returnFor: documentId,
              exchange: exchange || undefined,
              invoice: undefined,
            })
        : null,
    [canReturn, onSearchChange]
  )

  return (
    <div className="flex min-w-0 flex-col gap-4">
      {drafts ? (
        <InvoiceDraftsList summary={summary} onNew={onNew} />
      ) : (
        <InvoiceRegister
          search={search}
          onSearchChange={onSearchChange}
          onStartReturn={startReturn}
          place={place}
          summary={summary}
          onNew={onNew}
        />
      )}
      {place ? null : (
        <NewInvoiceDialog open={newOpen} onOpenChange={setNewOpen} />
      )}
      <HeldByAddress keys={["returnFor", place?.pin ? "tab" : undefined]}>
        <SaleReturnSheet
          originalId={canReturn ? search.returnFor : undefined}
          exchange={search.exchange}
          onClose={() =>
            onSearchChange({ returnFor: undefined, exchange: undefined })
          }
        />
      </HeldByAddress>
    </div>
  )
}

/** Invoices and returns: the register and the record peek. */
function InvoiceRegister({
  search,
  onSearchChange,
  onStartReturn,
  place,
  summary,
  onNew,
}: {
  search: InvoicesSearch
  onSearchChange: (patch: Partial<InvoicesSearch>) => void
  onStartReturn: StartReturn | null
  place?: DatabaseRegisterPlace
  summary?: InvoiceRegisterSummary
  /** New invoice, when the page opens its own (New invoice dialog). */
  onNew?: () => void
}) {
  const { user } = useAuth()
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const more = useInvoiceMoreActions()
  const canPay = can(user, "customer_payment_record")
  const [paying, setPaying] = useState<PayableInvoice | null>(null)

  // Returns changes the columns and words; each scope's are made once.
  const scopes = useMemo(
    () => ({
      invoices: scopeDefinition(false),
      returns: scopeDefinition(true),
    }),
    []
  )
  // A posted invoice's own property values are set by those who may
  // correct it; they are notes beside the invoice, never printed or posted.
  const canLabel = can(user, "correction_issue")
  const filters = useMemo(() => invoiceFilters(), [])
  const groups = useMemo(
    () => invoiceGroups(canPay ? setPaying : undefined),
    [canPay, setPaying]
  )
  const fetchPage = useCallback(
    (
      query: InvoiceQuery,
      offset: number,
      limit: number,
      signal?: AbortSignal
    ) => fetchInvoicePage(queryClient, query, offset, limit, signal),
    [queryClient]
  )
  const nextSteps = {
    newInvoice: onNew ?? (() => void navigate(newInvoiceLink())),
    // An old `view=grouped` link opens All invoices (see `legacy` below).
    browseInvoices: () =>
      place
        ? void navigate({ to: "/invoices" })
        : onSearchChange({ view: "grouped" }),
  }

  return (
    <DatabaseRegisterPage
      definition={{
        title: place?.title ?? "Invoices",
        icon: place?.icon ?? Invoice01Icon,
        moreLabel: "More invoice actions",
        ...scopes.invoices,
        byView: (shown) =>
          returnsView(shown) ? scopes.returns : scopes.invoices,
        // The shop's own properties follow the built-in columns of each
        // scope; Returns views take the returns columns and their groups.
        customProperties: {
          kind: "sale",
          canWrite: canLabel,
          lanes: customLanes,
          alternate: { columns: scopes.returns.columns, when: returnsView },
        },
        label: (shown) => (returnsView(shown) ? "Returns" : "Invoices"),
        views: {
          storageKey: INVOICE_VIEWS_STORAGE_KEY,
          defaults: DEFAULT_INVOICE_VIEWS,
          ...place?.views,
          firstGroup: "payment",
        },
        filters,
        // Returns have no payment state.
        groups: (shown) => (returnsView(shown) ? [] : groups),
        rowId: invoiceId,
        detail: INVOICE_LINES_DETAIL,
        rowLabel: invoiceRowLabel,
        face: invoiceFace,
        rowMuted: invoiceReversed,
        // The Type view's scope, then the Date and Payment rules exactly.
        rowInView: (row, shown) =>
          invoiceInView(row, shown) && invoicePassesRules(row, shown),
        source: (columnsOf) => ({
          kind: "paged",
          queryOf: (view, settled) =>
            applyInvoiceTab(
              invoiceQueryOf(view, settled, columnsOf(view)),
              summary ? search.status : undefined
            ),
          queryKey: invoicePagesKey,
          fetchPage,
          // Overdue follows the due date and a payment is never undone by
          // moving a card, so only an owed card dropped on Paid does
          // something: it opens Take payment.
          lanes: {
            payment: (query, option) => {
              const state = paymentStateOf(option.value)
              if (!state) return null
              if (query.payment.length && !query.payment.includes(state))
                return null
              return { ...query, payment: [state] }
            },
          },
          laneEmpty: (option) => {
            const state = paymentStateOf(option.value)
            return state ? PAYMENT_LANE_EMPTY[state] : "No invoices"
          },
        }),
        empty: {
          icon: Invoice01Icon,
          words: (state) =>
            invoicesEmptyWords(
              { ...state, tab: summary ? search.status : undefined },
              nextSteps
            ),
          keepFilters: (shown) =>
            shown.filters.type ? { type: shown.filters.type } : {},
        },
      }}
      url={{
        search,
        onChange: onSearchChange,
        pin: place?.pin,
        // Clear filters on an empty status tab goes back to All.
        clear: { status: undefined },
      }}
      titleBand={place?.titleBand}
      bandSearch={Boolean(summary)}
      statusTabs={
        summary
          ? (shown) => (returnsView(shown) ? undefined : summary.statusTabs)
          : undefined
      }
      figures={
        summary
          ? (shown) => (returnsView(shown) ? null : summary.figures)
          : undefined
      }
      rowNumbers={Boolean(summary)}
      totals={summary ? InvoiceTotals : undefined}
      legacy={[
        {
          // Views, payment, date, sort and page now live in the views: an
          // old link's view opens once, its payment and date filters land
          // on that view, and the rest leave the URL.
          when: (current) =>
            Boolean(
              legacyViewOf(current) ||
              current.payment ||
              current.date ||
              current.sort ||
              current.page
            ),
          view: (shown, current) => shown.id === legacyViewOf(current),
          filters: legacyFiltersOf,
          drop: {
            view: undefined,
            payment: undefined,
            date: undefined,
            sort: undefined,
            page: undefined,
          },
        },
      ]}
      record={{
        key: "invoice",
        layoutStorageKey: INVOICE_LAYOUT_STORAGE_KEY,
        fullPage: {
          open: (row) =>
            void navigate({
              to: "/documents/$documentId",
              params: { documentId: row.id },
            }),
        },
        render: (slot) => (
          <InvoiceRecord slot={slot} onStartReturn={onStartReturn} />
        ),
      }}
      newRecord={{
        allowed: true,
        label: "New invoice",
        start: onNew ?? (() => void navigate(newInvoiceLink())),
        inLanes: false,
        saved: "Invoice saved.",
      }}
      onMorePrefetch={more.warmSale}
      moreLead={[more.newSale]}
      moreActions={[
        { label: "Invoice drafts", render: <Link {...invoiceDraftsLink()} /> },
        {
          label: "Due dates on calendar",
          icon: Calendar03Icon,
          render: (
            <Link
              to="/calendar"
              search={{ view: "month", dates: "invoice_due" }}
            />
          ),
        },
        ...more.settings,
      ]}
    >
      <InvoicePaymentSheet
        invoice={paying}
        onOpenChange={(open) => {
          if (!open) setPaying(null)
        }}
      />
    </DatabaseRegisterPage>
  )
}

/** The rows of one cached invoice register page. */
function invoiceRowsOf(page: DocumentPage): readonly DocumentSummary[] {
  return page.rows
}

/**
 * The invoice peek. It reads the row's latest copy from the cached register
 * pages, so a save that refreshes the register shows at once; the
 * handed-over copy stands in only while no cached page holds the row.
 */
function InvoiceRecord({
  slot,
  onStartReturn,
}: {
  slot: DatabaseRecordSlot<DocumentSummary>
  onStartReturn: StartReturn | null
}) {
  const registerRow = useRegisterRow<DocumentPage, DocumentSummary>(
    businessQueryKey(["documents", "pages"] as const),
    slot.id,
    invoiceRowsOf
  )
  return (
    <InvoicePeek
      documentId={slot.id}
      row={registerRow ?? slot.row}
      sheetLayout={slot.sheetLayout}
      onStartReturn={onStartReturn}
      ids={slot.ids}
      onSwitch={slot.onSwitch}
      onClose={slot.onClose}
    />
  )
}
