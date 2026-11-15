import { useState, type ReactNode } from "react"
import { useQuery } from "@tanstack/react-query"
import { useNavigate } from "@tanstack/react-router"
import { HugeiconsIcon } from "@hugeicons/react"
import {
  DeliveryReturn01Icon,
  ShoppingBag01Icon,
} from "@hugeicons/core-free-icons"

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
import { ReverseDocumentSheet } from "@/features/documents/reverse-document-sheet"
import { RecordActionsMenu } from "@/features/sales-documents/record-actions-menu"
import { fetchDocument } from "@/lib/api"
import { useAuth } from "@/lib/auth"
import { isNotFound } from "@/lib/http"
import { keys } from "@/lib/query-keys"
import type { DocumentListRow, DocumentView, Party } from "@/lib/types"

import {
  DEFAULT_PURCHASE_BILL_VIEWS,
  PURCHASE_BILL_VIEWS_STORAGE_KEY,
  purchaseBillColumns,
} from "./purchase-bill-database"
import { partyName } from "./purchase-bill-search"
import {
  canUndoPurchase,
  isWholeDocument,
  purchaseBillRowOf,
} from "./purchase-bill-model"
import {
  PurchaseActionChips,
  PurchaseMoreItems,
  PurchasePrint,
  PurchaseSections,
  type PurchaseHeader,
} from "./purchase-bill-sheet"

/** "purchase" or "return". */
function purchaseNoun(docType: string | undefined) {
  return docType === "purchase_return" ? "return" : "purchase"
}

/**
 * The Purchases side peek (`bill=<id>`), the shared database peek
 * (DESIGN.md "Database views") as the invoice's: the number, Return and
 * Print as one-tap chips, the register's columns as properties, then
 * Details, Items, Serial numbers, Returns and Activity. Its ⋯ menu holds the
 * purchase's other actions (the full page, Copy link, the supplier or
 * customer, Pay supplier, Undo) and can switch to the full page
 * (`/documents/<id>`), which the viewer's choice (`sheetLayout`, read once
 * by the register) then opens instead. A saved purchase or return is posted:
 * nothing on it edits, it changes only by being returned or cancelled.
 * Printing prints the whole purchase, whatever tab is open.
 */
export function PurchaseBillPeek({
  billId,
  row,
  parties = [],
  sheetLayout,
  ids,
  onSwitch,
  onOpenBill,
  onReturn,
  onClose,
}: {
  billId: string | undefined
  /** The register row when it is loaded: shows at once, before the fetch. */
  row: DocumentListRow | undefined
  /** Names the supplier or customer of a purchase opened from its link. */
  parties?: readonly Party[]
  /** The register's Drawer or Full page choice. */
  sheetLayout: SheetLayoutChoice
  /** The rows the register's view shows, for previous and next. */
  ids?: readonly string[]
  onSwitch?: (id: string) => void
  /** Shows another purchase or return (a linked return, the original). */
  onOpenBill: (id: string) => void
  /** Absent when the person may not record supplier returns. */
  onReturn?: (id: string) => void
  onClose: () => void
}) {
  const navigate = useNavigate()
  // The Full page choice opens the record's own page instead of the peek.
  const openPage = sheetLayout.fullPage ? billId : undefined
  useOpenRecordPage(openPage, {
    leaveRegister: () =>
      void navigate({
        from: "/purchases",
        to: "/purchases",
        search: (previous) => ({ ...previous, bill: undefined }),
        replace: true,
      }),
    openPage: (id) =>
      void navigate({
        to: "/documents/$documentId",
        params: { documentId: id },
      }),
  })
  // The closing peek keeps the last purchase on screen while it slides away.
  const [last, setLast] = useState({ billId, row })
  if (billId && (billId !== last.billId || row !== last.row)) {
    setLast({ billId, row })
  }
  const shownId = billId ?? last.billId
  const shownRow = billId ? row : last.row
  const exit = useDatabasePeekExit(Boolean(billId) && !openPage)
  const detail = useQuery({
    queryKey: keys.document(shownId ?? ""),
    queryFn: () => fetchDocument(shownId ?? ""),
    enabled: Boolean(shownId) && !openPage,
  })

  if (!exit.shown || openPage || !shownId) return null
  const listRow = shownRow?.id === shownId ? shownRow : undefined
  const bill: DocumentView | undefined =
    detail.data?.id === shownId && Array.isArray(detail.data?.lines)
      ? detail.data
      : listRow && isWholeDocument(listRow)
        ? listRow
        : undefined
  const summary = bill ? purchaseBillRowOf(bill, listRow, parties) : listRow
  const noun = purchaseNoun(summary?.doc_type)
  // The register row carries the party's name; a purchase opened from its
  // link looks it up.
  const party = summary
    ? partyName(
        { party_id: summary.party_id, party_name: listRow?.party_name },
        parties
      )
    : undefined
  return (
    <>
      <div className="no-print contents">
        <DatabasePeek
          label={`${summary?.doc_number ?? (noun === "return" ? "Return" : "Purchase")}, ${noun} page`}
          noun={noun}
          ids={ids}
          currentId={shownId}
          onSwitch={onSwitch}
          onClose={onClose}
          closing={exit.closing}
          actions={
            summary ? (
              <PurchaseActionsMenu
                place="peek"
                header={summary}
                bill={bill}
                layout={sheetLayout.layout}
                showLayout={sheetLayout.showMenu}
                onLayoutChange={sheetLayout.setLayout}
              />
            ) : null
          }
        >
          {!bill && isNotFound(detail.error) ? (
            // A record the shop does not have cannot appear by trying again.
            <ErrorAlert
              error={detail.error}
              title={
                noun === "return" ? "Return not found" : "Purchase not found"
              }
              recovery={`This ${noun} could not be found. Search for it in Purchases.`}
            />
          ) : (
            <QueryGate
              isPending={!summary && detail.isPending}
              error={summary ? null : detail.error}
              onRetry={() => void detail.refetch()}
              isRetrying={detail.isFetching}
              errorTitle="Could not load this purchase"
              recovery={`This ${noun} could not be loaded. Check the connection and try again.`}
            >
              {summary ? (
                <PurchaseRecordBody
                  key={shownId}
                  row={summary}
                  chips={
                    bill ? (
                      <PurchaseActionChips bill={bill} onReturn={onReturn} />
                    ) : null
                  }
                  stale={<StaleRecordAlert query={detail} noun={noun} />}
                  sections={
                    <QueryGate
                      isPending={!bill && detail.isPending}
                      error={bill ? null : detail.error}
                      onRetry={() => void detail.refetch()}
                      isRetrying={detail.isFetching}
                      errorTitle={`Could not load this ${noun}`}
                    >
                      {bill ? (
                        <PurchaseSections
                          key={bill.id}
                          bill={bill}
                          party={party ?? ""}
                          layout="sheet"
                          brief
                          onOpenBill={onOpenBill}
                        />
                      ) : null}
                    </QueryGate>
                  }
                />
              ) : null}
            </QueryGate>
          )}
        </DatabasePeek>
      </div>
      {billId && bill ? <PurchasePrint bill={bill} party={party} /> : null}
    </>
  )
}

/**
 * The purchase's ⋯ menu in the peek's bar or on the full page's header
 * band: the Drawer or Full page choice, then the purchase's More items.
 * Undo's confirmation sits beside the menu, so it stays open once the menu
 * has closed.
 */
function PurchaseActionsMenu({
  place,
  header,
  bill,
  layout,
  showLayout,
  onLayoutChange,
}: {
  place: "peek" | "page"
  header: PurchaseHeader & Pick<DocumentListRow, "doc_number">
  /** The loaded purchase: Undo waits for it. */
  bill: DocumentView | undefined
  layout: SheetLayout
  showLayout: boolean
  onLayoutChange: (layout: SheetLayout) => void
}) {
  const { user } = useAuth()
  const [undoOpen, setUndoOpen] = useState(false)
  return (
    <>
      <RecordActionsMenu
        label={`More for ${header.doc_number}`}
        place={place}
        layout={layout}
        showLayout={showLayout}
        onLayoutChange={onLayoutChange}
      >
        <PurchaseMoreItems
          header={header}
          bill={bill}
          openPage={place === "peek"}
          onUndo={() => setUndoOpen(true)}
        />
      </RecordActionsMenu>
      {bill && canUndoPurchase(user, bill) ? (
        <ReverseDocumentSheet
          key={bill.id}
          document={bill}
          open={undoOpen}
          onOpenChange={setUndoOpen}
        />
      ) : null}
    </>
  )
}

/** The register's columns as the record's properties, in the open view's order. */
function PurchaseProperties({ row }: { row: DocumentListRow }) {
  const views = useDatabaseViews(
    PURCHASE_BILL_VIEWS_STORAGE_KEY,
    DEFAULT_PURCHASE_BILL_VIEWS,
    "status"
  )
  const returns = row.doc_type === "purchase_return"
  return (
    <DatabaseProperties
      row={row}
      columns={purchaseBillColumns(returns)}
      views={views}
      label={returns ? "Return properties" : "Purchase properties"}
      idPrefix={`purchase-${row.id}`}
    />
  )
}

/**
 * The purchase's page, like a Notion database page: its tile and number
 * (read only: numbering is the server's, and a saved purchase is posted),
 * the one-tap actions, the properties, then the sections. The peek shows it
 * whole; a full page may leave the sections to its aside.
 */
function PurchaseRecordBody({
  row,
  chips,
  stale,
  sections,
  children,
}: {
  /** The row the properties show. */
  row: DocumentListRow
  /** Return and Print, once the purchase has loaded. */
  chips: ReactNode
  stale: ReactNode
  sections?: ReactNode
  children?: ReactNode
}) {
  const returns = row.doc_type === "purchase_return"
  return (
    <div className="flex min-w-0 flex-col gap-6">
      {stale}
      <div className="flex flex-col gap-4">
        <DatabasePageTitle
          leading={
            <IconTile size="hero">
              <HugeiconsIcon
                icon={returns ? DeliveryReturn01Icon : ShoppingBag01Icon}
                aria-hidden="true"
              />
            </IconTile>
          }
          value={row.doc_number}
          label={returns ? "Return number" : "Purchase number"}
        />
        {chips ? <div className="ps-6">{chips}</div> : null}
        <PurchaseProperties row={row} />
      </div>
      {children}
      {sections}
    </div>
  )
}
