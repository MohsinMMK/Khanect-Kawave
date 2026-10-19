import { useState, type ReactNode } from "react"
import { useQuery } from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"
import { HugeiconsIcon } from "@hugeicons/react"
import {
  BarCode01Icon,
  Calendar03Icon,
  DeliveryReturn01Icon,
  DeliveryTruck01Icon,
  InformationCircleIcon,
  LeftToRightListBulletIcon,
  Money03Icon,
  Note01Icon,
  PrinterIcon,
  ShoppingBag01Icon,
  Tag01Icon,
  UserCircleIcon,
  Wallet01Icon,
} from "@hugeicons/core-free-icons"

import { DocumentDetail } from "@/components/document-detail"
import { FormSheet } from "@/components/form-sheet"
import { IconTile } from "@/components/icon-tile"
import { MoneyText } from "@/components/money-text"
import { QueryGate } from "@/components/query-state"
import {
  NotAdded,
  RecordProfileColumns,
  RecordRow,
  RecordSection,
  RecordSections,
} from "@/components/record-profile"
import {
  ActionChipLabel,
  RecordActionChips,
  SheetLayoutMenu,
  SheetMoreMenu,
} from "@/components/record-sheet-parts"
import {
  ACTION_PICKER_WORDS,
  useSheetLayout,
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
import { fetchDocument } from "@/lib/api"
import { useOriginReturnDocuments } from "@/lib/document-list"
import {
  lineCatalogDetailLines,
  lineIdentityLines,
  lineQuantityLabel,
} from "@/lib/line-identity"
import { displayQuantity } from "@/lib/money"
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
  billStatusTone,
  billTypeLabel,
  documentTotal,
  formatQatarShortDay,
  isPurchaseBill,
  partyName,
} from "./purchase-bill-search"

type BillSection = "details" | "items" | "serials" | "returns"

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
const LAYOUT_STORAGE_KEY = "kawave.purchases.sheet-layout"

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
 * Return and Print as one-tap actions, then Details, Items, Serial numbers
 * and Returns. The full purchase page sits in More. Starting a return opens
 * the return task sheet. The header can switch between a drawer and a
 * full-width page that keeps the details on the left; phones always get a
 * tall bottom drawer. Printing prints the whole purchase, whatever tab is
 * open.
 */
export function PurchaseBillSheet({
  billId,
  row,
  parties,
  onClose,
  onOpenBill,
  onReturn,
}: {
  billId: string | undefined
  /** The register row when it is loaded: shows the header at once. */
  row: DocumentListRow | undefined
  parties: Party[]
  onClose: () => void
  /** Shows another purchase or return in this sheet. */
  onOpenBill: (id: string) => void
  /** Absent when the person may not record supplier returns. */
  onReturn?: (id: string) => void
}) {
  const open = Boolean(billId)
  // A closing sheet keeps the bill it showed until it has slid away.
  const [shownId, setShownId] = useState(billId)
  if (billId && billId !== shownId) setShownId(billId)
  const viewId = billId ?? shownId
  const sheetLayout = useSheetLayout(LAYOUT_STORAGE_KEY)
  const fullPage = sheetLayout.fullPage
  const detail = useQuery({
    queryKey: keys.document(viewId ?? ""),
    queryFn: () => fetchDocument(viewId ?? ""),
    enabled: Boolean(viewId),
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
  const party = header ? partyName(header, parties) : undefined
  return (
    <>
      <FormSheet
        open={open}
        onOpenChange={(next) => {
          if (!next) onClose()
        }}
        title={header?.doc_number ?? (isReturn ? "Return" : "Purchase")}
        headerLayout="record"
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
          bill ? <BillActionChips bill={bill} onReturn={onReturn} /> : undefined
        }
        headerActions={
          <>
            {sheetLayout.showMenu ? (
              <SheetLayoutMenu
                layout={sheetLayout.layout}
                onLayoutChange={sheetLayout.setLayout}
              />
            ) : null}
            <SheetMoreMenu label="More actions for this purchase">
              <DropdownMenuGroup>
                {header ? (
                  <DropdownMenuItem
                    render={
                      <Link
                        to="/documents/$documentId"
                        params={{ documentId: header.id }}
                      />
                    }
                  >
                    {isReturn ? "Open full return" : "Open full purchase"}
                  </DropdownMenuItem>
                ) : null}
                {header?.party_id ? (
                  header.doc_type === "customer_purchase" ? (
                    <DropdownMenuItem
                      render={
                        <Link
                          to="/customers"
                          search={{ customer: header.party_id }}
                        />
                      }
                    >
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
                      Open supplier
                    </DropdownMenuItem>
                  )
                ) : null}
              </DropdownMenuGroup>
            </SheetMoreMenu>
          </>
        }
        size={fullPage ? "full" : "profile"}
        contentSizing="fill"
        mobileDrawerSize="tall"
        mobileClosePlacement="header"
        printHidden
        footer={null}
      >
        {viewId ? (
          <QueryGate
            isPending={!bill && detail.isPending}
            error={bill ? null : detail.error}
            onRetry={() => void detail.refetch()}
            isRetrying={detail.isFetching}
            errorTitle="Could not load this purchase"
          >
            {bill ? (
              <SheetBody
                key={bill.id}
                bill={bill}
                party={party ?? ""}
                fullPage={fullPage}
                onOpenBill={onOpenBill}
              />
            ) : null}
          </QueryGate>
        ) : null}
      </FormSheet>
      {open && bill ? (
        <div className="purchase-print-receipt print-only">
          <DocumentDetail document={bill} partyName={party} />
        </div>
      ) : null}
    </>
  )
}

/**
 * The header's second row: Return (a saved purchase, for staff who may
 * record returns) and Print. An action the bill cannot take leaves its
 * chip out.
 */
function BillActionChips({
  bill,
  onReturn,
}: {
  bill: DocumentView
  onReturn?: (id: string) => void
}) {
  function chip(action: BillAction): ReactNode {
    switch (action) {
      case "return":
        return onReturn &&
          isPurchaseBill(bill.doc_type) &&
          bill.status === "posted" ? (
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
    />
  )
}

function SheetBody({
  bill,
  party,
  fullPage,
  onOpenBill,
}: {
  bill: DocumentView
  party: string
  fullPage: boolean
  onOpenBill: (id: string) => void
}) {
  const [section, setSection] = useState<BillSection>("details")
  // Details sit in the left column on the full page, so its tabs start at
  // Items.
  const shownSection: BillSection =
    fullPage && section === "details" ? "items" : section
  const details = <BillDetails bill={bill} party={party} />
  const tabs = (
    <Tabs
      value={shownSection}
      onValueChange={(value) => setSection(value as BillSection)}
      className="min-w-0"
    >
      <TabsList variant="bar" aria-label="Purchase sections">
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
      </TabsList>
      {fullPage ? null : (
        <TabsContent value="details" className="mt-2">
          {details}
        </TabsContent>
      )}
      <TabsContent value="items" className="mt-2">
        <BillLines bill={bill} />
      </TabsContent>
      <TabsContent value="serials" className="mt-2">
        <BillSerials bill={bill} />
      </TabsContent>
      <TabsContent value="returns" className="mt-2">
        <BillReturns bill={bill} onOpenBill={onOpenBill} />
      </TabsContent>
    </Tabs>
  )
  return fullPage ? (
    <RecordProfileColumns details={details}>{tabs}</RecordProfileColumns>
  ) : (
    tabs
  )
}

/** Who it was with, when it was saved and how it was paid. */
function BillDetails({ bill, party }: { bill: DocumentView; party: string }) {
  const isReturn = bill.doc_type === "purchase_return"
  const credit = bill.original_on_account
  return (
    <RecordSections>
      <RecordSection title={isReturn ? "Return" : "Purchase"}>
        <RecordRow
          icon={
            bill.doc_type === "customer_purchase"
              ? UserCircleIcon
              : DeliveryTruck01Icon
          }
          label={
            bill.doc_type === "customer_purchase" ? "Customer" : "Supplier"
          }
        >
          {bill.party_id ? party : <NotAdded />}
        </RecordRow>
        <RecordRow icon={Tag01Icon} label="Type">
          {billTypeLabel(bill.doc_type)}
        </RecordRow>
        <RecordRow icon={InformationCircleIcon} label="Status">
          <StatusDot tone={billStatusTone(bill.status)}>
            {staffLabel(bill.status)}
          </StatusDot>
        </RecordRow>
        <RecordRow icon={Calendar03Icon} label="Date">
          <span dir="auto">{formatQatarPostedOn(bill.posted_at)}</span>
        </RecordRow>
        <RecordRow icon={Money03Icon} label="Net total">
          <MoneyText value={documentTotal(bill)} />
        </RecordRow>
        <RecordRow icon={Note01Icon} label="Notes">
          {bill.memo.trim() ? bill.memo : <NotAdded />}
        </RecordRow>
      </RecordSection>
      <RecordSection title={isReturn ? "Refund" : "Payment"}>
        {bill.settlements.length ? (
          bill.settlements.map((settlement) => (
            <RecordRow
              key={settlement.id}
              icon={Wallet01Icon}
              label={settlementLabel(settlement.method)}
            >
              <MoneyText value={settlement.amount} />
            </RecordRow>
          ))
        ) : (
          <RecordRow icon={Wallet01Icon} label="Paid">
            <NotAdded>No payments recorded</NotAdded>
          </RecordRow>
        )}
        {credit !== "0.00" ? (
          <RecordRow icon={Money03Icon} label="Credit when saved">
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
      density="register"
      dividers={false}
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
          <RecordRow icon={ShoppingBag01Icon} label="Purchase">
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
              <RecordRow
                key={returned.id}
                icon={DeliveryReturn01Icon}
                label={formatQatarShortDay(returned.posted_at)}
              >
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
            <RecordRow icon={DeliveryReturn01Icon} label="Returns">
              <NotAdded>No returns linked to this purchase</NotAdded>
            </RecordRow>
          )}
        </QueryGate>
      </RecordSection>
    </RecordSections>
  )
}
