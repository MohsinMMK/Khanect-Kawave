import { useId, useState, type ReactNode } from "react"
import { useQuery } from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"
import { HugeiconsIcon, type IconSvgElement } from "@hugeicons/react"
import {
  Activity01Icon,
  BarCode01Icon,
  Building03Icon,
  Calendar03Icon,
  DeliveryReturn01Icon,
  FullScreenIcon,
  InformationCircleIcon,
  LeftToRightListBulletIcon,
  Link01Icon,
  Money03Icon,
  MoneySend01Icon,
  Package01Icon,
  PrinterIcon,
  UndoIcon,
  UserIcon,
} from "@hugeicons/core-free-icons"

import {
  DatabaseReadCell,
  OptionChip,
} from "@/components/database/database-cells"
import { DatabaseInlineTable } from "@/components/database/database-inline-table"
import type { DatabaseColumn } from "@/components/database/database-model"
import { DocumentDetail } from "@/components/document-detail"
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
import { RecordPageTabs } from "@/components/record-page"
import {
  ACTION_PICKER_WORDS,
  type SheetLayout,
} from "@/components/record-sheet-model"
import { Button } from "@/components/ui/button"
import { SectionTitle } from "@/components/workspace-heading"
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
import { isCancelledDocument } from "@/lib/document-status"
import { useOriginReturnDocuments } from "@/lib/document-list"
import {
  lineCatalogDetailLines,
  lineIdentityLines,
  lineQuantityLabel,
} from "@/lib/line-identity"
import {
  displayQuantity,
  formatMoney,
  moneyEqual,
  zeroMoney,
} from "@/lib/money"
import { can } from "@/lib/permissions"
import { formatQatarPostedOn } from "@/lib/posted-on"
import { keys } from "@/lib/query-keys"
import { staffLabel } from "@/lib/staff-labels"
import type {
  DocumentLineView,
  DocumentListRow,
  DocumentView,
} from "@/lib/types"

import {
  billStatus,
  billTypeLabel,
  documentTotal,
  isPurchaseBill,
  purchaseDate,
} from "./purchase-bill-search"
import { billStatusOption, canUndoPurchase } from "./purchase-bill-model"

type BillSection = "details" | "items" | "serials" | "returns" | "activity"

type BillAction = "return" | "print"

/** The header's one-tap actions, in chip and + Action picker order. */
const BILL_ACTIONS: readonly {
  value: BillAction
  label: string
  description: string
  icon: IconSvgElement
}[] = [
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

function settlementLabel(method: string) {
  if (method === "bank_transfer") return "Bank transfer"
  if (method === "card_terminal") return "Card terminal"
  if (method === "on_account") return "On account"
  return staffLabel(method)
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

/** The purchase's or return's identity, as the header and its menu read it. */
export type PurchaseHeader = Pick<
  DocumentListRow,
  "id" | "doc_type" | "party_id" | "transaction_date" | "posted_at"
>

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
  header: PurchaseHeader
  /** The loaded purchase: Undo waits for it. */
  bill: DocumentView | undefined
  layout: SheetLayout
  showLayout: boolean
  onLayoutChange: (layout: SheetLayout) => void
}) {
  const { user } = useAuth()
  const [undoOpen, setUndoOpen] = useState(false)
  const noun = header.doc_type === "purchase_return" ? "return" : "purchase"
  return (
    <>
      {showLayout ? (
        <SheetLayoutMenu layout={layout} onLayoutChange={onLayoutChange} />
      ) : null}
      <SheetMoreMenu label={`More ${noun} actions`}>
        <PurchaseMoreItems
          header={header}
          bill={bill}
          openPage={layout !== "page"}
          onUndo={() => setUndoOpen(true)}
        />
      </SheetMoreMenu>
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

/**
 * The More menu's groups, shared by the drawer, the database peek and the
 * full page: Open page (`openPage`), Copy link and Show on calendar; the
 * supplier or customer and Pay supplier; then Undo, which `onUndo` opens
 * beside the menu so it outlives it.
 */
export function PurchaseMoreItems({
  header,
  bill,
  openPage,
  onUndo,
}: {
  header: PurchaseHeader
  /** The loaded purchase: Undo waits for it. */
  bill: DocumentView | undefined
  /** Offer the purchase's own page (left out on that page). */
  openPage: boolean
  onUndo: () => void
}) {
  const { user } = useAuth()
  const isReturn = header.doc_type === "purchase_return"
  const canUndo = canUndoPurchase(user, bill)
  const canPay =
    header.doc_type === "supplier_purchase" &&
    Boolean(header.party_id) &&
    can(user, "supplier_payment_record")
  return (
    <>
      <DropdownMenuGroup>
        {openPage ? (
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
        ) : null}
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
                <Link to="/customers" search={{ customer: header.party_id }} />
              }
            >
              <HugeiconsIcon icon={UserIcon} aria-hidden="true" />
              Open customer
            </DropdownMenuItem>
          ) : (
            <DropdownMenuItem
              render={
                <Link to="/suppliers" search={{ supplier: header.party_id }} />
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
          <DropdownMenuItem variant="destructive" onClick={onUndo}>
            <HugeiconsIcon icon={UndoIcon} aria-hidden="true" />
            Undo
          </DropdownMenuItem>
        </DropdownMenuGroup>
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
  brief = false,
  onOpenBill,
}: {
  bill: DocumentView
  party: string
  layout: "sheet" | "page"
  /**
   * The database peek: its properties already show the supplier, type,
   * status, date and total, so Details leaves them out.
   */
  brief?: boolean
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
            <PurchaseDetails bill={bill} party={party} brief={brief} />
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

/**
 * Who it was with, when it was saved and how it was paid. `brief` (the
 * database peek) leaves out what its properties already show.
 */
export function PurchaseDetails({
  bill,
  party,
  brief = false,
}: {
  bill: DocumentView
  party: string
  brief?: boolean
}) {
  const isReturn = bill.doc_type === "purchase_return"
  const credit = bill.original_on_account
  return (
    <RecordSections>
      <RecordSection title={isReturn ? "Return" : "Purchase"}>
        {brief ? null : (
          <>
            <RecordRow
              label={
                bill.doc_type === "customer_purchase" ? "Customer" : "Supplier"
              }
            >
              {bill.party_id ? party : <NotAdded />}
            </RecordRow>
            <RecordRow label="Type">{billTypeLabel(bill.doc_type)}</RecordRow>
            <RecordRow label="Status">
              <OptionChip option={billStatusOption(billStatus(bill))} />
            </RecordRow>
            <RecordRow label="Date">
              <span dir="auto">{purchaseDate(bill)}</span>
            </RecordRow>
          </>
        )}
        <RecordRow label="Saved">
          <span dir="auto">{formatQatarPostedOn(bill.posted_at)}</span>
        </RecordRow>
        {brief ? null : (
          <RecordRow label="Net total">
            <MoneyText value={documentTotal(bill)} />
          </RecordRow>
        )}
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
        {!moneyEqual(credit, zeroMoney()) ? (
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

type BillLineRow = { id: string; line: DocumentLineView }

const BILL_LINES_STORAGE_KEY = "kawave.purchases.bill-lines.views.v1"
const BILL_RETURNS_STORAGE_KEY = "kawave.purchases.bill-returns.views.v1"

/** The item lines' columns: each only shows; typed, with no filter rules. */
const BILL_LINE_COLUMNS: readonly DatabaseColumn<BillLineRow>[] = [
  {
    id: "item",
    type: "text",
    noRules: true,
    label: "Item",
    icon: Package01Icon,
    width: 260,
    title: true,
    value: ({ line }) => lineTitle(line),
    cell: ({ line }, wrapped) => {
      const details = lineCatalogDetailLines(line)
      return (
        <span className="flex min-w-0 flex-1 items-center ps-2">
          <DatabaseReadCell wrapped={wrapped}>
            <bdi className="truncate font-medium">{lineTitle(line)}</bdi>
            {details.length ? (
              <span className="truncate text-muted-foreground">
                <bdi>{details.join(" · ")}</bdi>
              </span>
            ) : null}
          </DatabaseReadCell>
        </span>
      )
    },
  },
  {
    id: "quantity",
    type: "quantity",
    noRules: true,
    label: "Quantity",
    icon: LeftToRightListBulletIcon,
    width: 120,
    numeric: true,
    value: ({ line }) => Number(line.quantity),
    preview: ({ line }) => lineQuantityLabel(line),
    cell: ({ line }) => (
      <DatabaseReadCell numeric>
        <bdi dir="ltr">{lineQuantityLabel(line)}</bdi>
      </DatabaseReadCell>
    ),
  },
  {
    id: "cost",
    type: "money",
    noRules: true,
    label: "Unit cost",
    icon: Money03Icon,
    width: 130,
    numeric: true,
    money: true,
    format: (value) => formatMoney(String(value)),
    value: ({ line }) => Number(line.unit_cost ?? line.unit_price),
    cell: ({ line }) => (
      <DatabaseReadCell numeric>
        <MoneyText value={line.unit_cost ?? line.unit_price} />
      </DatabaseReadCell>
    ),
  },
  {
    id: "total",
    type: "money",
    noRules: true,
    label: "Total",
    icon: Money03Icon,
    width: 130,
    numeric: true,
    money: true,
    format: (value) => formatMoney(String(value)),
    value: ({ line }) => Number(line.line_amount),
    cell: ({ line }) => (
      <DatabaseReadCell numeric>
        <MoneyText value={line.line_amount} />
      </DatabaseReadCell>
    ),
  },
]

/**
 * Each item line with its quantity and cost, then the net total. Also the
 * register row's unfolded lines (`PURCHASE_BILL_LINES_DETAIL`), stacked on
 * phones there.
 */
export function BillLines({
  bill,
  stackOnPhones = false,
}: {
  bill: DocumentView
  stackOnPhones?: boolean
}) {
  const rows: BillLineRow[] = itemLines(bill).map((line) => ({
    id: String(line.line_no),
    line,
  }))
  return (
    <DatabaseInlineTable
      label="Purchase items"
      storageKey={BILL_LINES_STORAGE_KEY}
      columns={BILL_LINE_COLUMNS}
      rows={rows}
      rowId={(row) => row.id}
      rowLabel={(row) => lineTitle(row.line)}
      empty="This purchase has no item lines."
      footer={
        <span>
          Net total <MoneyText value={documentTotal(bill)} />
        </span>
      }
      stackOnPhones={stackOnPhones}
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
  const returnsTitle = isPurchase ? "Returns to supplier" : "Returns from it"
  const returnsTitleId = useId()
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
      <section
        aria-labelledby={returnsTitleId}
        className="flex min-w-0 flex-col gap-4"
      >
        <SectionTitle id={returnsTitleId} level={3} size="sm">
          {returnsTitle}
        </SectionTitle>
        <QueryGate
          isPending={Boolean(originId) && related.isPending}
          error={related.error}
          onRetry={() => void related.refetch()}
          isRetrying={related.isFetching}
          errorTitle="Could not load returns"
        >
          <DatabaseInlineTable
            label={returnsTitle}
            storageKey={BILL_RETURNS_STORAGE_KEY}
            columns={billReturnColumns(bill.id, onOpenBill)}
            rows={returns}
            rowId={(returned) => returned.id}
            rowLabel={(returned) => returned.doc_number}
            empty="No returns linked to this purchase"
          />
        </QueryGate>
      </section>
    </RecordSections>
  )
}

/**
 * The linked returns' columns: each only shows, typed with no filter rules
 * (a purchase has few returns). A return other than the one open opens in
 * its place.
 */
function billReturnColumns(
  currentId: string,
  onOpenBill: (id: string) => void
): DatabaseColumn<DocumentView>[] {
  return [
    {
      id: "number",
      type: "identifier",
      noRules: true,
      label: "Return",
      icon: DeliveryReturn01Icon,
      width: 170,
      title: true,
      value: (returned) => returned.doc_number,
      cell: (returned, wrapped) => (
        <span className="flex min-w-0 flex-1 items-center ps-2">
          <DatabaseReadCell wrapped={wrapped}>
            {returned.id === currentId ? (
              <bdi className="truncate font-medium">{returned.doc_number}</bdi>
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
          </DatabaseReadCell>
        </span>
      ),
    },
    {
      id: "date",
      type: "date",
      noRules: true,
      label: "Date",
      icon: Calendar03Icon,
      width: 130,
      sortable: true,
      value: (returned) => registerBusinessDay(returned) ?? "",
      preview: (returned) => purchaseDate(returned),
      cell: (returned) => (
        <DatabaseReadCell>{purchaseDate(returned)}</DatabaseReadCell>
      ),
    },
    {
      id: "status",
      type: "status",
      noRules: true,
      label: "Status",
      icon: Activity01Icon,
      width: 130,
      value: (returned) => billStatus(returned),
      preview: (returned) => staffLabel(billStatus(returned)),
      cell: (returned, wrapped) => (
        <DatabaseReadCell wrapped={wrapped}>
          <OptionChip option={billStatusOption(billStatus(returned))} />
        </DatabaseReadCell>
      ),
    },
    {
      id: "total",
      type: "money",
      noRules: true,
      label: "Total",
      icon: Money03Icon,
      width: 130,
      numeric: true,
      money: true,
      // A cancelled (reversed) return sent nothing back: it stays out of
      // Sum and Average.
      inCalc: (returned) => !isCancelledDocument(returned),
      format: (value) => formatMoney(String(value)),
      value: (returned) => Number(documentTotal(returned)),
      cell: (returned) => (
        <DatabaseReadCell numeric>
          <MoneyText value={documentTotal(returned)} />
        </DatabaseReadCell>
      ),
    },
  ]
}
