import { useState, type ReactNode } from "react"
import { useQuery } from "@tanstack/react-query"
import { Link, useNavigate } from "@tanstack/react-router"
import { HugeiconsIcon } from "@hugeicons/react"
import {
  Activity01Icon,
  BarCode01Icon,
  Building03Icon,
  DeliveryReturn01Icon,
  FullScreenIcon,
  InformationCircleIcon,
  LeftToRightListBulletIcon,
  Link01Icon,
  MoneySend01Icon,
  PrinterIcon,
  ShoppingBag01Icon,
  UndoIcon,
  UserIcon,
} from "@hugeicons/core-free-icons"

import { DocumentDetail } from "@/components/document-detail"
import { FormSheet } from "@/components/form-sheet"
import { IconTile } from "@/components/icon-tile"
import { MoneyText } from "@/components/money-text"
import { QueryGate } from "@/components/query-state"
import {
  NotAdded,
  RecordRow,
  RecordSection,
  RecordSections,
} from "@/components/record-profile"
import {
  ActionChipLabel,
  RecordActionChips,
  SheetLayoutMenu,
  SheetMoreMenu,
  ShowOnCalendarItem,
} from "@/components/record-sheet-parts"
import { RecordPageTabs, StaleRecordAlert } from "@/components/record-page"
import { useOpenRecordPage } from "@/components/record-page-model"
import {
  ACTION_PICKER_WORDS,
  type SheetLayout,
  type SheetLayoutChoice,
  useRecordAddMode,
} from "@/components/record-sheet-model"
import { RecordsTable } from "@/components/records-table"
import { StatusDot } from "@/components/register-cells"
import { type RegisterViewDefinition } from "@/components/register-view-tabs"
import { Button } from "@/components/ui/button"
import {
  DropdownMenuGroup,
  DropdownMenuItem,
} from "@/components/ui/dropdown-menu"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { DocumentDeliveryPanel } from "@/features/documents/document-delivery-panel"
import { LiveBalances } from "@/features/documents/live-balances"
import { ReverseDocumentSheet } from "@/features/documents/reverse-document-sheet"
import { usePrintSetup } from "@/features/invoices/invoice-panel-model"
import { registerBusinessDay } from "@/features/invoices/invoice-register"
import { copyRecordLink } from "@/features/sales-documents/record-link"
import { fetchDocument } from "@/lib/api"
import { useAuth } from "@/lib/auth"
import { useOriginReturnDocuments } from "@/lib/document-list"
import { isCancelledDocument } from "@/lib/document-status"
import {
  lineCatalogDetailLines,
  lineIdentityLines,
  lineQuantityLabel,
} from "@/lib/line-identity"
import { displayQuantity } from "@/lib/money"
import { can } from "@/lib/permissions"
import { formatQatarPostedOn } from "@/lib/posted-on"
import { keys } from "@/lib/query-keys"
import { staffLabel } from "@/lib/staff-labels"
import type {
  DocumentLineView,
  DocumentListRow,
  DocumentView,
  Party,
} from "@/lib/types"

import {
  billStatus,
  billTypeLabel,
  documentTotal,
  isPurchaseBill,
  partyName,
  purchaseDate,
} from "./purchase-bill-search"
import { statusTone } from "@/lib/status-tones"

type BillSection = "details" | "items" | "serials" | "returns" | "activity"

type BillAction = "return" | "print"

/** The header's one-tap actions, in chip and + Action picker order. */
const BILL_ACTIONS: readonly RegisterViewDefinition<BillAction>[] = [
  {
    value: "return",
    label: "Return",
    description: "Send items from this purchase back to the supplier",
    icon: DeliveryReturn01Icon,
  },
  {
    value: "print",
    label: "Print",
    description: "Print the whole purchase",
    icon: PrinterIcon,
  },
]

const DEFAULT_BILL_ACTIONS: readonly BillAction[] = BILL_ACTIONS.map(
  (action) => action.value
)

const ACTIONS_STORAGE_KEY = "kawave.purchases.sheet-actions"

/** The sheet's Drawer or Full page choice, shared with the full page. */
export const PURCHASE_LAYOUT_STORAGE_KEY = "kawave.purchases.sheet-layout"

function settlementLabel(method: string) {
  if (method === "bank_transfer") return "Bank transfer"
  if (method === "card_terminal") return "Card terminal"
  if (method === "on_account") return "On account"
  return staffLabel(method)
}

/** A list row that already carries the whole document (older API shape). */
function isWholeDocument(
  row: DocumentListRow
): row is DocumentListRow & DocumentView {
  const candidate = row as Partial<DocumentView>
  return Array.isArray(candidate.lines) && Array.isArray(candidate.settlements)
}

/**
 * A saved purchase or supplier return over the register (`bill=<id>`),
 * laid out like the customer sheet: the number and supplier in the header,
 * Return and Print as one-tap actions, then Details, Items, Serial numbers,
 * Returns and Activity. Choosing Full page opens the purchase's own page
 * (`/documents/<id>`, `purchase-page.tsx`) instead. Starting a return opens
 * the return task sheet. Printing prints the whole purchase, whatever tab
 * is open.
 */
export function PurchaseBillSheet({
  billId,
  row,
  parties,
  sheetLayout,
  onClose,
  onOpenBill,
  onReturn,
}: {
  billId: string | undefined
  /** The register row when it is loaded: shows the header at once. */
  row: DocumentListRow | undefined
  parties: Party[]
  /** The register's Drawer or Full page choice. */
  sheetLayout: SheetLayoutChoice
  onClose: () => void
  /** Shows another purchase or return in this sheet. */
  onOpenBill: (id: string) => void
  /** Absent when the person may not record supplier returns. */
  onReturn?: (id: string) => void
}) {
  // A closing sheet keeps the bill it showed until it has slid away.
  const { open, viewId } = useRecordAddMode({ recordId: billId })
  const navigate = useNavigate()
  // The Full page choice opens the record's own page instead of the sheet.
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
  const detail = useQuery({
    queryKey: keys.document(viewId ?? ""),
    queryFn: () => fetchDocument(viewId ?? ""),
    enabled: Boolean(viewId) && !openPage,
  })
  const listRow = row?.id === viewId ? row : undefined
  const bill: DocumentView | undefined =
    detail.data?.id === viewId && Array.isArray(detail.data?.lines)
      ? detail.data
      : listRow && isWholeDocument(listRow)
        ? listRow
        : undefined
  const header = bill ?? listRow
  const isReturn = header?.doc_type === "purchase_return"
  // The register row carries the party's name; a bill opened from its link
  // looks it up.
  const party = header
    ? partyName(
        { party_id: header.party_id, party_name: listRow?.party_name },
        parties
      )
    : undefined
  const shown = viewId && !openPage ? viewId : undefined
  return (
    <>
      <FormSheet
        open={open && !openPage}
        onOpenChange={(next) => {
          if (!next) onClose()
        }}
        title={header?.doc_number ?? (isReturn ? "Return" : "Purchase")}
        headerLayout="record"
        descriptionFit="yield"
        titleLeading={
          <IconTile size="sm">
            <HugeiconsIcon
              icon={isReturn ? DeliveryReturn01Icon : ShoppingBag01Icon}
              aria-hidden="true"
            />
          </IconTile>
        }
        description={party}
        headerRow={
          bill ? (
            <PurchaseActionChips bill={bill} onReturn={onReturn} />
          ) : undefined
        }
        headerActions={
          header ? (
            <PurchaseHeaderActions
              header={header}
              bill={bill}
              layout={sheetLayout.layout}
              showLayout={sheetLayout.showMenu}
              onLayoutChange={sheetLayout.setLayout}
            />
          ) : null
        }
        size="profile"
        contentSizing="fill"
        mobileDrawerSize="tall"
        mobileClosePlacement="header"
        printHidden
        footer={null}
      >
        {shown ? (
          <QueryGate
            isPending={!bill && detail.isPending}
            error={bill ? null : detail.error}
            onRetry={() => void detail.refetch()}
            isRetrying={detail.isFetching}
            errorTitle="Could not load this purchase"
          >
            {bill ? (
              <div className="flex min-w-0 flex-col gap-4">
                <StaleRecordAlert
                  query={detail}
                  noun={isReturn ? "return" : "purchase"}
                />
                <PurchaseSections
                  key={bill.id}
                  bill={bill}
                  party={party ?? ""}
                  layout="sheet"
                  onOpenBill={onOpenBill}
                />
              </div>
            ) : null}
          </QueryGate>
        ) : null}
      </FormSheet>
      {open && !openPage && bill ? (
        <PurchasePrint bill={bill} party={party} />
      ) : null}
    </>
  )
}

/** The whole purchase as Print prints it, hidden on screen. */
export function PurchasePrint({
  bill,
  party,
}: {
  bill: DocumentView
  party: string | undefined
}) {
  return (
    <div className="purchase-print-receipt print-only">
      <DocumentDetail document={bill} partyName={party} />
    </div>
  )
}

/**
 * The layout menu (when the viewer may switch) and More: the full page
 * (from the drawer), Copy link, the supplier or customer, Pay supplier and
 * Undo. The full page leaves out Open page, being that page.
 */
export function PurchaseHeaderActions({
  header,
  bill,
  layout,
  showLayout,
  onLayoutChange,
}: {
  header: Pick<
    DocumentListRow,
    "id" | "doc_type" | "party_id" | "transaction_date" | "posted_at"
  >
  /** The loaded purchase: Undo waits for it. */
  bill: DocumentView | undefined
  layout: SheetLayout
  showLayout: boolean
  onLayoutChange: (layout: SheetLayout) => void
}) {
  const { user } = useAuth()
  const [undoOpen, setUndoOpen] = useState(false)
  const isReturn = header.doc_type === "purchase_return"
  const noun = isReturn ? "return" : "purchase"
  const canUndo = Boolean(
    bill &&
    can(user, "document_reverse") &&
    !isCancelledDocument(bill) &&
    !bill.sales_work_item_id &&
    bill.source !== "deposit_apply" &&
    bill.source !== "advance_apply"
  )
  const canPay =
    header.doc_type === "supplier_purchase" &&
    Boolean(header.party_id) &&
    can(user, "supplier_payment_record")
  return (
    <>
      {showLayout ? (
        <SheetLayoutMenu layout={layout} onLayoutChange={onLayoutChange} />
      ) : null}
      <SheetMoreMenu label={`More ${noun} actions`}>
        <DropdownMenuGroup>
          {layout === "page" ? null : (
            <DropdownMenuItem
              render={
                <Link
                  to="/documents/$documentId"
                  params={{ documentId: header.id }}
                />
              }
            >
              <HugeiconsIcon icon={FullScreenIcon} aria-hidden="true" />
              {isReturn ? "Open return page" : "Open purchase page"}
            </DropdownMenuItem>
          )}
          <DropdownMenuItem
            onClick={() => void copyRecordLink(`/documents/${header.id}`)}
          >
            <HugeiconsIcon icon={Link01Icon} aria-hidden="true" />
            Copy link
          </DropdownMenuItem>
          <ShowOnCalendarItem day={registerBusinessDay(bill ?? header)} />
        </DropdownMenuGroup>
        {header.party_id ? (
          <DropdownMenuGroup>
            {header.doc_type === "customer_purchase" ? (
              <DropdownMenuItem
                render={
                  <Link
                    to="/customers"
                    search={{ customer: header.party_id }}
                  />
                }
              >
                <HugeiconsIcon icon={UserIcon} aria-hidden="true" />
                Open customer
              </DropdownMenuItem>
            ) : (
              <DropdownMenuItem
                render={
                  <Link
                    to="/suppliers"
                    search={{ supplier: header.party_id }}
                  />
                }
              >
                <HugeiconsIcon icon={Building03Icon} aria-hidden="true" />
                Open supplier
              </DropdownMenuItem>
            )}
            {canPay ? (
              <DropdownMenuItem
                render={
                  <Link
                    to="/money"
                    search={{
                      task: "supplier-payment",
                      party: header.party_id,
                    }}
                  />
                }
              >
                <HugeiconsIcon icon={MoneySend01Icon} aria-hidden="true" />
                Pay supplier
              </DropdownMenuItem>
            ) : null}
          </DropdownMenuGroup>
        ) : null}
        {canUndo ? (
          <DropdownMenuGroup>
            <DropdownMenuItem
              variant="destructive"
              onClick={() => setUndoOpen(true)}
            >
              <HugeiconsIcon icon={UndoIcon} aria-hidden="true" />
              Undo
            </DropdownMenuItem>
          </DropdownMenuGroup>
        ) : null}
      </SheetMoreMenu>
      {bill && canUndo ? (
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

/**
 * The one-tap actions: Return (a saved purchase, for staff who may record
 * returns) and Print. An action the bill cannot take leaves its chip out.
 * `rows` lets them wrap in the full page's left column.
 */
export function PurchaseActionChips({
  bill,
  onReturn,
  rows = false,
}: {
  bill: DocumentView
  onReturn?: (id: string) => void
  rows?: boolean
}) {
  function chip(action: BillAction): ReactNode {
    switch (action) {
      case "return":
        return onReturn &&
          isPurchaseBill(bill.doc_type) &&
          billStatus(bill) === "posted" ? (
          <Button
            type="button"
            variant="view-chip"
            size="view-chip"
            aria-label="Return to supplier"
            onClick={() => onReturn(bill.id)}
          >
            <ActionChipLabel icon={DeliveryReturn01Icon} label="Return" />
          </Button>
        ) : null
      case "print":
        return (
          <Button
            type="button"
            variant="view-chip"
            size="view-chip"
            aria-label="Print"
            onClick={() => window.print()}
          >
            <ActionChipLabel icon={PrinterIcon} label="Print" />
          </Button>
        )
    }
  }
  return (
    <RecordActionChips
      label="Purchase actions"
      actions={BILL_ACTIONS}
      defaults={DEFAULT_BILL_ACTIONS}
      storageKey={ACTIONS_STORAGE_KEY}
      words={ACTION_PICKER_WORDS}
      chip={chip}
      rows={rows}
    />
  )
}

/** Non-sale PDF and email, for staff who may export or send documents. */
function deliveryAllowed(user: ReturnType<typeof useAuth>["user"]) {
  const capabilities = user?.capabilities ?? []
  return {
    canExport: capabilities.includes("document_export"),
    canSend: capabilities.includes("delivery_request"),
  }
}

/**
 * The record's tabs in either layout: Details (the sheet only; the full
 * page keeps them in its left column), Items, Serial numbers, Returns and
 * Activity (PDF and email, and the supplier's current balance).
 */
export function PurchaseSections({
  bill,
  party,
  layout,
  onOpenBill,
}: {
  bill: DocumentView
  party: string
  layout: "sheet" | "page"
  onOpenBill: (id: string) => void
}) {
  const fullPage = layout === "page"
  const { user } = useAuth()
  const delivery = deliveryAllowed(user)
  const showDelivery = delivery.canExport || delivery.canSend
  const showBalance = bill.doc_type !== "customer_purchase"
  const showActivity = showDelivery || showBalance
  const [section, setSection] = useState<BillSection>("details")
  // Details sit in the left column on the full page, so its tabs start at
  // Items.
  const shownSection: BillSection =
    (fullPage && section === "details") ||
    (!showActivity && section === "activity")
      ? "items"
      : section
  const content = fullPage ? "mt-0" : "mt-2"
  const list = (
    <TabsList
      variant="scroll"
      aria-label={
        bill.doc_type === "purchase_return"
          ? "Return sections"
          : "Purchase sections"
      }
    >
      {fullPage ? null : (
        <TabsTrigger value="details">
          <HugeiconsIcon icon={InformationCircleIcon} aria-hidden="true" />
          Details
        </TabsTrigger>
      )}
      <TabsTrigger value="items">
        <HugeiconsIcon icon={LeftToRightListBulletIcon} aria-hidden="true" />
        Items
      </TabsTrigger>
      <TabsTrigger value="serials">
        <HugeiconsIcon icon={BarCode01Icon} aria-hidden="true" />
        Serial numbers
      </TabsTrigger>
      <TabsTrigger value="returns">
        <HugeiconsIcon icon={DeliveryReturn01Icon} aria-hidden="true" />
        Returns
      </TabsTrigger>
      {showActivity ? (
        <TabsTrigger value="activity">
          <HugeiconsIcon icon={Activity01Icon} aria-hidden="true" />
          Activity
        </TabsTrigger>
      ) : null}
    </TabsList>
  )
  return (
    <Tabs
      value={shownSection}
      onValueChange={(value) => setSection(value as BillSection)}
      className="min-w-0"
    >
      <RecordPageTabs layout={layout} list={list}>
        {fullPage ? null : (
          <TabsContent value="details" className="mt-2">
            <PurchaseDetails bill={bill} party={party} />
          </TabsContent>
        )}
        <TabsContent value="items" className={content}>
          <BillLines bill={bill} />
        </TabsContent>
        <TabsContent value="serials" className={content}>
          <BillSerials bill={bill} />
        </TabsContent>
        <TabsContent value="returns" className={content}>
          <BillReturns bill={bill} onOpenBill={onOpenBill} />
        </TabsContent>
        {showActivity ? (
          <TabsContent value="activity" className={content}>
            <BillActivity
              bill={bill}
              delivery={delivery}
              showDelivery={showDelivery}
              showBalance={showBalance}
            />
          </TabsContent>
        ) : null}
      </RecordPageTabs>
    </Tabs>
  )
}

/** PDF and email with their history, then the supplier's balance today. */
function BillActivity({
  bill,
  delivery,
  showDelivery,
  showBalance,
}: {
  bill: DocumentView
  delivery: { canExport: boolean; canSend: boolean }
  showDelivery: boolean
  showBalance: boolean
}) {
  const print = usePrintSetup()
  const detail = useQuery({
    queryKey: keys.document(bill.id),
    queryFn: () => fetchDocument(bill.id),
    enabled: false,
  })
  return (
    <div className="flex min-w-0 flex-col gap-4">
      {showDelivery ? (
        <DocumentDeliveryPanel
          key={`${bill.id}:${bill.render_document_sha256 ?? "unavailable"}`}
          document={bill}
          canExport={delivery.canExport}
          canSend={delivery.canSend}
          defaults={print.defaults}
          onReload={async () => {
            const result = await detail.refetch()
            if (result.error) throw result.error
            return result.data
          }}
        />
      ) : null}
      {showBalance ? (
        <LiveBalances
          documentId={bill.id}
          partyId={bill.party_id}
          customerSide={false}
        />
      ) : null}
    </div>
  )
}

/** Who it was with, when it was saved and how it was paid. */
export function PurchaseDetails({
  bill,
  party,
}: {
  bill: DocumentView
  party: string
}) {
  const isReturn = bill.doc_type === "purchase_return"
  const credit = bill.original_on_account
  const status = billStatus(bill)
  return (
    <RecordSections>
      <RecordSection title={isReturn ? "Return" : "Purchase"}>
        <RecordRow
          label={
            bill.doc_type === "customer_purchase" ? "Customer" : "Supplier"
          }
        >
          {bill.party_id ? party : <NotAdded />}
        </RecordRow>
        <RecordRow label="Type">{billTypeLabel(bill.doc_type)}</RecordRow>
        <RecordRow label="Status">
          <StatusDot tone={statusTone("bill", status)}>
            {staffLabel(status)}
          </StatusDot>
        </RecordRow>
        <RecordRow label="Date">
          <span dir="auto">{purchaseDate(bill)}</span>
        </RecordRow>
        <RecordRow label="Saved">
          <span dir="auto">{formatQatarPostedOn(bill.posted_at)}</span>
        </RecordRow>
        <RecordRow label="Net total">
          <MoneyText value={documentTotal(bill)} />
        </RecordRow>
        <RecordRow label="Notes">
          {bill.memo.trim() ? bill.memo : <NotAdded />}
        </RecordRow>
      </RecordSection>
      <RecordSection title={isReturn ? "Refund" : "Payment"}>
        {bill.settlements.length ? (
          bill.settlements.map((settlement) => (
            <RecordRow
              key={settlement.id}
              label={settlementLabel(settlement.method)}
            >
              <MoneyText value={settlement.amount} />
            </RecordRow>
          ))
        ) : (
          <RecordRow label="Paid">
            <NotAdded>No payments recorded</NotAdded>
          </RecordRow>
        )}
        {credit !== "0.00" ? (
          <RecordRow label="Credit when saved">
            <MoneyText value={credit} />
          </RecordRow>
        ) : null}
      </RecordSection>
    </RecordSections>
  )
}

function itemLines(bill: DocumentView) {
  return bill.lines.filter((line) => line.line_kind !== "account")
}

/** Each item line with its quantity and cost, then the net total. */
function BillLines({ bill }: { bill: DocumentView }) {
  const rows = itemLines(bill).map((line) => ({
    id: String(line.line_no),
    line,
  }))
  return (
    <RecordsTable
      fit={false}
      density="register"
      rows={rows}
      caption="Purchase items"
      emptyTitle="No items"
      emptyDescription="This purchase has no item lines."
      columnFit
      columns={[
        {
          id: "item",
          header: "Item",
          cell: ({ line }) => (
            <span className="flex min-w-0 flex-col">
              <bdi className="truncate">{lineTitle(line)}</bdi>
              {lineCatalogDetailLines(line).map((detail) => (
                <span
                  key={detail}
                  className="truncate text-xs text-muted-foreground"
                >
                  <bdi>{detail}</bdi>
                </span>
              ))}
            </span>
          ),
        },
        {
          id: "quantity",
          header: "Quantity",
          numeric: true,
          hideOnMobile: true,
          cell: ({ line }) => <bdi dir="ltr">{lineQuantityLabel(line)}</bdi>,
        },
        {
          id: "cost",
          header: "Unit cost",
          numeric: true,
          hideOnMobile: true,
          cell: ({ line }) => (
            <MoneyText value={line.unit_cost ?? line.unit_price} />
          ),
        },
        {
          id: "total",
          header: "Total",
          numeric: true,
          cell: ({ line }) => <MoneyText value={line.line_amount} />,
        },
      ]}
      footer={
        <span>
          Net total <MoneyText value={documentTotal(bill)} />
        </span>
      }
    />
  )
}

function lineTitle(line: DocumentLineView) {
  const identity = line.identity
    ? lineIdentityLines(line)
    : ["IMEI or serial number not saved with this purchase"]
  return identity[0] ?? staffLabel(line.line_kind)
}

/** The IMEI and serial numbers saved with each device line. */
function BillSerials({ bill }: { bill: DocumentView }) {
  const lines = itemLines(bill).filter((line) =>
    Boolean(line.identity?.imeis.length || line.identity?.serial)
  )
  if (!lines.length) {
    return (
      <p className="py-4 text-sm text-muted-foreground">
        No IMEI or serial numbers were saved with this purchase.
      </p>
    )
  }
  return (
    <RecordSections>
      {lines.map((line) => {
        const identity = line.identity
        const single = line.quantity === "1.0000" || line.quantity === "1"
        const title =
          [identity.product_name, identity.variant_name]
            .filter(Boolean)
            .join(" ") || staffLabel(line.line_kind)
        return (
          <section
            key={line.line_no}
            aria-label={title}
            className="flex min-w-0 flex-col gap-1 text-sm"
          >
            <p className="font-medium">{title}</p>
            <p className="text-xs text-muted-foreground">
              Saved with the purchase ·{" "}
              {single ? "one unit" : `${displayQuantity(line.quantity)} units`}
              {single && identity.imeis.length > 1 ? " · dual IMEI" : ""}
            </p>
            <dl className="mt-1 flex flex-col gap-1">
              {identity.imeis.map((imei, index) => (
                <div
                  key={`${line.line_no}-imei-${index}`}
                  className="flex flex-wrap justify-between gap-3"
                >
                  <dt className="text-muted-foreground">IMEI {index + 1}</dt>
                  <dd className="break-all tabular-nums">{imei}</dd>
                </div>
              ))}
              {identity.serial ? (
                <div className="flex flex-wrap justify-between gap-3">
                  <dt className="text-muted-foreground">Serial</dt>
                  <dd className="break-all tabular-nums">{identity.serial}</dd>
                </div>
              ) : null}
            </dl>
          </section>
        )
      })}
    </RecordSections>
  )
}

/**
 * Returns linked to this purchase, or for a return the purchase it came
 * from and its other returns. Each opens in this sheet.
 */
function BillReturns({
  bill,
  onOpenBill,
}: {
  bill: DocumentView
  onOpenBill: (id: string) => void
}) {
  const isPurchase = isPurchaseBill(bill.doc_type)
  const originId = isPurchase ? bill.id : bill.originating_document_id
  const related = useOriginReturnDocuments(originId ?? "")
  const returns = (related.data ?? []).filter(
    (returned) => returned.originating_document_id === originId
  )
  return (
    <RecordSections>
      {!isPurchase ? (
        <RecordSection title="Original purchase">
          <RecordRow label="Purchase">
            {originId ? (
              <Button
                type="button"
                variant="link"
                size="text-link"
                onClick={() => onOpenBill(originId)}
              >
                Show original purchase
              </Button>
            ) : (
              <NotAdded>Not linked</NotAdded>
            )}
          </RecordRow>
        </RecordSection>
      ) : null}
      <RecordSection
        title={isPurchase ? "Returns to supplier" : "Returns from it"}
      >
        <QueryGate
          isPending={Boolean(originId) && related.isPending}
          error={related.error}
          onRetry={() => void related.refetch()}
          isRetrying={related.isFetching}
          errorTitle="Could not load returns"
        >
          {returns.length ? (
            returns.map((returned) => (
              <RecordRow key={returned.id} label={purchaseDate(returned)}>
                <span className="flex min-w-0 flex-1 items-center justify-between gap-2">
                  {returned.id === bill.id ? (
                    <bdi className="truncate">{returned.doc_number}</bdi>
                  ) : (
                    <Button
                      type="button"
                      variant="link"
                      size="text-link"
                      aria-label={`Show return ${returned.doc_number}`}
                      onClick={() => onOpenBill(returned.id)}
                    >
                      <bdi>{returned.doc_number}</bdi>
                    </Button>
                  )}
                  <MoneyText value={documentTotal(returned)} />
                </span>
              </RecordRow>
            ))
          ) : (
            <RecordRow label="Returns">
              <NotAdded>No returns linked to this purchase</NotAdded>
            </RecordRow>
          )}
        </QueryGate>
      </RecordSection>
    </RecordSections>
  )
}
