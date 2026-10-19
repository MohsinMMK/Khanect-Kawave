import { useState, type ReactElement, type ReactNode } from "react"
import { useQuery } from "@tanstack/react-query"
import { Link, useNavigate } from "@tanstack/react-router"
import { HugeiconsIcon } from "@hugeicons/react"
import {
  Activity01Icon,
  ArrowTurnBackwardIcon,
  Book02Icon,
  Calendar03Icon,
  CheckmarkCircle02Icon,
  Clock01Icon,
  File01Icon,
  Invoice01Icon,
  Money03Icon,
  MoneyReceive01Icon,
  MoneySend01Icon,
  Note01Icon,
  PackageIcon,
  PrinterIcon,
  TaxesIcon,
  UserCircleIcon,
  Wallet01Icon,
} from "@hugeicons/core-free-icons"

import { CopyableId } from "@/components/copyable-id"
import { DocumentDetail } from "@/components/document-detail"
import { IconTile } from "@/components/icon-tile"
import { MoneyText } from "@/components/money-text"
import { StatusDot } from "@/components/register-cells"
import {
  NotAdded,
  RecordRow,
  RecordSection,
  RecordSections,
} from "@/components/record-profile"
import {
  RecordPage,
  RecordPageDetails,
  RecordPageIdentity,
  RecordPageTabs,
  StaleRecordAlert,
} from "@/components/record-page"
import { useRecordPageBack } from "@/components/record-page-model"
import {
  ACTION_CHIP_CLASS,
  ACTION_PICKER_WORDS,
  useSheetLayout,
} from "@/components/record-sheet-model"
import {
  ActionChipLabel,
  RecordActionChips,
  SheetLayoutMenu,
  SheetMoreMenu,
} from "@/components/record-sheet-parts"
import type { RegisterViewDefinition } from "@/components/register-view-tabs"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Button, buttonVariants } from "@/components/ui/button"
import {
  DropdownMenuGroup,
  DropdownMenuItem,
} from "@/components/ui/dropdown-menu"
import {
  Table,
  TableBody,
  TableCaption,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import {
  INVOICE_LAYOUT_STORAGE_KEY,
  usePrintSetup,
} from "@/features/invoices/invoice-panel-model"
import { viewCustomerLink } from "@/features/invoices/invoice-links"
import { billStatusTone } from "@/features/purchases/purchase-bill-search"
import { copyRecordLink } from "@/features/sales-documents/record-link"
import { fetchDocument, fetchParty } from "@/lib/api"
import { useAuth } from "@/lib/auth"
import { lineIdentityLines, lineQuantityLabel } from "@/lib/line-identity"
import { moneyEqual, sumMoney } from "@/lib/money"
import { can } from "@/lib/permissions"
import { keys } from "@/lib/query-keys"
import { documentDateFacts } from "@/lib/render-document-dates"
import { staffLabel } from "@/lib/staff-labels"
import type { DocumentView } from "@/lib/types"
import { DocumentDeliveryPanel } from "./document-delivery-panel"
import { LiveBalances } from "./live-balances"
import { ReverseDocumentSheet } from "./reverse-document-sheet"

/*
 * The full page (`/documents/<id>`) of a saved record that has no page of
 * its own: a sale return, a credit note, a payment, deposit or advance, an
 * expense, a cash movement or an opening balance. Laid out like the
 * customer's (`RecordPage`): the number, the one-tap actions and every
 * detail on the left; Items, Activity (PDF, email and balances) and the
 * accounting entries as tabs on the right. Print prints the saved record.
 * Invoices and purchases open on their own pages instead.
 */

/** The record's kind in shop words, for the page band and its details. */
const KIND_LABELS: Record<string, string> = {
  sale_return: "Return",
  sale_credit_note: "Credit note",
  customer_receipt: "Customer payment",
  customer_deposit: "Customer deposit",
  customer_deposit_refund: "Deposit refund",
  supplier_payment: "Supplier payment",
  supplier_advance: "Supplier advance",
  supplier_advance_refund: "Advance refund",
  cash_expense: "Expense",
  card_settlement: "Card payout",
  cash_movement: "Cash in or out",
  cash_variance: "Cash difference",
  trade_in_offset: "Trade-in",
  opening_balance: "Opening balance",
  inventory_adjustment: "Stock correction",
}

function kindLabel(docType: string): string {
  return KIND_LABELS[docType] ?? staffLabel(docType)
}

const CUSTOMER_TYPES = [
  "sale_return",
  "sale_credit_note",
  "customer_receipt",
  "customer_deposit",
  "customer_deposit_refund",
  "trade_in_offset",
]
const SUPPLIER_TYPES = [
  "supplier_payment",
  "supplier_advance",
  "supplier_advance_refund",
]
/**
 * Records with PDF and email (non-sale delivery), and with the customer's
 * or supplier's balance today.
 */
const DELIVERY_TYPES = [
  "sale_return",
  "sale_credit_note",
  "customer_receipt",
  "customer_deposit",
  "customer_deposit_refund",
  ...SUPPLIER_TYPES,
]

type PartySide = "customer" | "supplier" | "either"

function partySide(docType: string): PartySide {
  if (CUSTOMER_TYPES.includes(docType)) return "customer"
  if (SUPPLIER_TYPES.includes(docType)) return "supplier"
  return "either"
}

const PARTY_WORDS: Record<PartySide, string> = {
  customer: "Customer",
  supplier: "Supplier",
  either: "Customer or supplier",
}

/**
 * A link to who the record was with: the customer's or supplier's sheet on
 * its register. A record that may be either (an expense, an opening
 * balance) goes through `/parties/<id>`, which opens the right register.
 */
function partyLink(
  side: PartySide,
  partyId: string,
  props: { className?: string; children?: ReactNode } = {}
): ReactElement {
  if (side === "customer")
    return <Link {...viewCustomerLink(partyId)} {...props} />
  if (side === "supplier")
    return <Link to="/suppliers" search={{ supplier: partyId }} {...props} />
  return <Link to="/parties/$partyId" params={{ partyId }} {...props} />
}

/** Where Back goes when the page was opened directly. */
type ParentRegister =
  | { to: "/invoices"; search: { view?: "returns" } }
  | { to: "/money" | "/trade-ins" | "/accounting" | "/" }

function parentRegister(docType: string): ParentRegister {
  if (docType === "sale_return")
    return { to: "/invoices", search: { view: "returns" } }
  if (docType === "sale_credit_note") return { to: "/invoices", search: {} }
  if (docType === "trade_in_offset") return { to: "/trade-ins" }
  if (docType === "opening_balance" || docType === "inventory_adjustment")
    return { to: "/accounting" }
  if (
    CUSTOMER_TYPES.includes(docType) ||
    SUPPLIER_TYPES.includes(docType) ||
    docType.startsWith("cash_") ||
    docType === "card_settlement"
  )
    return { to: "/money" }
  return { to: "/" }
}

/** Money that moved with the record, named from the shop's side. */
function paymentSectionTitle(docType: string): string {
  return docType === "sale_return" ? "Refund" : "Payment"
}

function settlementLabel(method: string): string {
  return method === "on_account" ? "On account" : staffLabel(method)
}

type DocumentAction = "print" | "original" | "party"

const DOCUMENT_ACTIONS: readonly RegisterViewDefinition<DocumentAction>[] = [
  {
    value: "print",
    label: "Print",
    description: "Print the saved record.",
    icon: PrinterIcon,
  },
  {
    value: "original",
    label: "Original",
    description: "Open the record this one came from.",
    icon: Invoice01Icon,
  },
  {
    value: "party",
    label: "Customer or supplier",
    description: "Open who the record was with.",
    icon: UserCircleIcon,
  },
]
const DEFAULT_DOCUMENT_ACTIONS: readonly DocumentAction[] = [
  "print",
  "original",
  "party",
]
const ACTIONS_STORAGE_KEY = "kawave.documents.page-actions"

type DocumentSection = "items" | "activity" | "accounting"

export function DocumentRecordPage({ document }: { document: DocumentView }) {
  const navigate = useNavigate()
  const { user } = useAuth()
  const isReturn = document.doc_type === "sale_return"
  // A return shares the invoice sheet, so it shares its layout choice.
  const sheetLayout = useSheetLayout(INVOICE_LAYOUT_STORAGE_KEY, {
    onPhones: true,
  })
  const query = useQuery({
    queryKey: keys.document(document.id),
    queryFn: () => fetchDocument(document.id),
  })
  const print = usePrintSetup()
  const side = partySide(document.doc_type)
  // The name frozen on the record; only an older record without one loads
  // its customer or supplier.
  const frozenName = document.render_document?.customer?.name ?? undefined
  const party = useQuery({
    queryKey: keys.party(document.party_id ?? ""),
    queryFn: () => fetchParty(document.party_id ?? ""),
    enabled: Boolean(document.party_id) && !frozenName,
  })
  const partyName = frozenName ?? party.data?.display_name
  const [undoOpen, setUndoOpen] = useState(false)
  const parent = parentRegister(document.doc_type)
  const goBack = useRecordPageBack(() => {
    void navigate(parent)
  })
  const label = kindLabel(document.doc_type)
  // A generated apply record, or one made by a sales work item, undoes from
  // where it was made.
  const canUndo = Boolean(
    can(user, "document_reverse") &&
    !document.sales_work_item_id &&
    document.source !== "deposit_apply" &&
    document.source !== "advance_apply"
  )
  const icon = isReturn
    ? ArrowTurnBackwardIcon
    : side === "customer"
      ? MoneyReceive01Icon
      : side === "supplier"
        ? MoneySend01Icon
        : File01Icon
  const original = document.originating_document_id
  const originalWord = isReturn ? "original invoice" : "original record"

  const chip = (action: DocumentAction): ReactNode => {
    switch (action) {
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
      case "original":
        return original ? (
          <Link
            to="/documents/$documentId"
            params={{ documentId: original }}
            className={ACTION_CHIP_CLASS}
            aria-label={`View ${originalWord}`}
          >
            <ActionChipLabel icon={Invoice01Icon} label="Original" />
          </Link>
        ) : null
      case "party":
        return document.party_id
          ? partyLink(side, document.party_id, {
              className: ACTION_CHIP_CLASS,
              children: (
                <ActionChipLabel
                  icon={UserCircleIcon}
                  label={PARTY_WORDS[side]}
                />
              ),
            })
          : null
    }
  }

  const headerActions = (
    <>
      {isReturn && sheetLayout.showMenu ? (
        <SheetLayoutMenu
          layout="page"
          onLayoutChange={(layout) => {
            sheetLayout.setLayout(layout)
            if (layout === "drawer")
              void navigate({
                to: "/invoices",
                search: { view: "returns", invoice: document.id },
                replace: true,
              })
          }}
        />
      ) : null}
      <SheetMoreMenu
        label={isReturn ? "More return actions" : "More document actions"}
      >
        <DropdownMenuGroup>
          <DropdownMenuItem
            onClick={() => void copyRecordLink(`/documents/${document.id}`)}
          >
            Copy link
          </DropdownMenuItem>
          <DropdownMenuItem onClick={() => window.print()}>
            Print
          </DropdownMenuItem>
        </DropdownMenuGroup>
        {original || document.party_id ? (
          <DropdownMenuGroup>
            {original ? (
              <DropdownMenuItem
                render={
                  <Link
                    to="/documents/$documentId"
                    params={{ documentId: original }}
                  />
                }
              >
                {`View ${originalWord}`}
              </DropdownMenuItem>
            ) : null}
            {document.party_id ? (
              <DropdownMenuItem render={partyLink(side, document.party_id)}>
                {`Open ${PARTY_WORDS[side].toLowerCase()}`}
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
              Undo
            </DropdownMenuItem>
          </DropdownMenuGroup>
        ) : null}
      </SheetMoreMenu>
    </>
  )

  return (
    <>
      <div className="no-print">
        <RecordPage
          label={label}
          onBack={goBack}
          headerActions={headerActions}
          aside={
            <DocumentSections
              document={document}
              defaults={print.defaults}
              onReload={async () => {
                const result = await query.refetch()
                if (result.error) throw result.error
                return result.data
              }}
            />
          }
        >
          <RecordPageIdentity
            leading={
              <IconTile size="hero">
                <HugeiconsIcon icon={icon} aria-hidden="true" />
              </IconTile>
            }
            title={document.doc_number}
            description={
              partyName ? <bdi dir="auto">{partyName}</bdi> : undefined
            }
          >
            <RecordActionChips
              label={isReturn ? "Return actions" : "Document actions"}
              actions={DOCUMENT_ACTIONS}
              defaults={DEFAULT_DOCUMENT_ACTIONS}
              storageKey={ACTIONS_STORAGE_KEY}
              words={ACTION_PICKER_WORDS}
              chip={chip}
              rows
            />
          </RecordPageIdentity>
          <RecordPageDetails>
            {print.settings.isError ? (
              // Print stays available on the default style; the notice
              // says so and offers another try.
              <Alert variant="warning">
                <AlertTitle>Print settings unavailable</AlertTitle>
                <AlertDescription layout="inline-action">
                  <span>
                    The shop&apos;s print settings could not load, so the
                    default style is used.
                  </span>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={print.settings.isFetching}
                    onClick={() => void print.settings.refetch()}
                  >
                    {print.settings.isFetching ? "Working" : "Try again"}
                  </Button>
                </AlertDescription>
              </Alert>
            ) : null}
            <StaleRecordAlert query={query} noun={label.toLowerCase()} />
            <DocumentFacts
              document={document}
              title={label}
              side={side}
              partyName={partyName}
              originalWord={originalWord}
            />
            <div className="flex flex-wrap items-center gap-2">
              <CopyableId value={document.id} label="Support reference" />
            </div>
          </RecordPageDetails>
        </RecordPage>
      </div>
      {/* What Print prints: the saved record, as the customer sees it. */}
      <div className="print-only">
        <DocumentDetail
          document={document}
          partyName={partyName}
          shopName={print.settings.data?.shop_name}
        />
      </div>
      {canUndo ? (
        <ReverseDocumentSheet
          key={document.id}
          document={document}
          open={undoOpen}
          onOpenChange={setUndoOpen}
        />
      ) : null}
    </>
  )
}

/** Who it was with, its dates and status, its total and how it was paid. */
function DocumentFacts({
  document,
  title,
  side,
  partyName,
  originalWord,
}: {
  document: DocumentView
  title: string
  side: PartySide
  partyName: string | undefined
  originalWord: string
}) {
  const dates = documentDateFacts(document)
  // Payments, deposits and advances have no item lines: their total is what
  // was paid. A record with neither shows no total.
  const paid = document.settlements.filter(
    (settlement) => settlement.method !== "on_account"
  )
  const total = document.lines.length
    ? sumMoney(document.lines.map((line) => line.line_amount))
    : paid.length
      ? sumMoney(paid.map((settlement) => settlement.amount))
      : null
  const onAccount = document.original_on_account
  const link = buttonVariants({ variant: "link", size: "text-link" })
  return (
    <RecordSections>
      <RecordSection title={title} oneLine>
        <RecordRow icon={UserCircleIcon} label={PARTY_WORDS[side]}>
          {document.party_id ? (
            partyLink(side, document.party_id, {
              className: link,
              children: <bdi>{partyName ?? `Open ${PARTY_WORDS[side]}`}</bdi>,
            })
          ) : (
            <NotAdded>
              {side === "customer" ? "Walk-in customer" : "Not added"}
            </NotAdded>
          )}
        </RecordRow>
        <RecordRow icon={CheckmarkCircle02Icon} label="Status">
          <StatusDot tone={billStatusTone(document.status)}>
            {staffLabel(document.status)}
          </StatusDot>
        </RecordRow>
        <RecordRow icon={Calendar03Icon} label="Date">
          <bdi>{dates.transactionDate}</bdi>
        </RecordRow>
        <RecordRow icon={Clock01Icon} label="Saved">
          <bdi>{dates.recordedAt}</bdi>
        </RecordRow>
        {total !== null ? (
          <RecordRow icon={Money03Icon} label="Total">
            <MoneyText value={total} />
          </RecordRow>
        ) : null}
        {document.offset_amount ? (
          <RecordRow icon={Money03Icon} label="Offset">
            <MoneyText value={document.offset_amount} />
          </RecordRow>
        ) : null}
        {document.originating_document_id ? (
          <RecordRow icon={Invoice01Icon} label="Original">
            <Link
              to="/documents/$documentId"
              params={{ documentId: document.originating_document_id }}
              className={link}
            >
              {`View ${originalWord}`}
            </Link>
          </RecordRow>
        ) : null}
        <RecordRow icon={TaxesIcon} label="Tax">
          {document.tax_applied
            ? "Not a tax invoice"
            : "No tax applied; not a tax invoice"}
        </RecordRow>
        <RecordRow icon={Note01Icon} label="Notes">
          {document.memo.trim() ? (
            <span className="whitespace-pre-line">{document.memo}</span>
          ) : (
            <NotAdded />
          )}
        </RecordRow>
      </RecordSection>
      <RecordSection title={paymentSectionTitle(document.doc_type)} oneLine>
        {document.settlements.length ? (
          document.settlements.map((settlement) => (
            <RecordRow
              key={settlement.id}
              icon={Wallet01Icon}
              label={settlementLabel(settlement.method)}
            >
              <span className="flex min-w-0 flex-wrap items-baseline gap-x-2">
                <MoneyText value={settlement.amount} />
                {settlement.terminal_reference ? (
                  <span className="text-muted-foreground">
                    Ref <bdi dir="ltr">{settlement.terminal_reference}</bdi>
                  </span>
                ) : null}
              </span>
            </RecordRow>
          ))
        ) : (
          <RecordRow icon={Wallet01Icon} label="Paid">
            <NotAdded>No payments recorded</NotAdded>
          </RecordRow>
        )}
        {!moneyEqual(onAccount, "0.00") ? (
          <RecordRow icon={Money03Icon} label="On account when saved">
            <MoneyText value={onAccount} />
          </RecordRow>
        ) : null}
      </RecordSection>
    </RecordSections>
  )
}

/**
 * The right column: Items, Activity (PDF and email, then the balance
 * today) for the records that have them, and the accounting entries.
 */
function DocumentSections({
  document,
  defaults,
  onReload,
}: {
  document: DocumentView
  defaults: ReturnType<typeof usePrintSetup>["defaults"]
  onReload: () => Promise<unknown>
}) {
  const { user } = useAuth()
  const capabilities = user?.capabilities ?? []
  const canExport = capabilities.includes("document_export")
  const canSend = capabilities.includes("delivery_request")
  const showDelivery =
    DELIVERY_TYPES.includes(document.doc_type) && (canExport || canSend)
  const showBalance = DELIVERY_TYPES.includes(document.doc_type)
  const showActivity = showDelivery || showBalance
  const showAccounting = document.journal_lines.length > 0
  // Payments, deposits and advances have no item lines, so they open on
  // their next section instead of an empty Items tab.
  const showItems =
    document.lines.length > 0 || (!showActivity && !showAccounting)
  const available: DocumentSection[] = [
    ...(showItems ? (["items"] as const) : []),
    ...(showActivity ? (["activity"] as const) : []),
    ...(showAccounting ? (["accounting"] as const) : []),
  ]
  const [section, setSection] = useState<DocumentSection | null>(null)
  const shown: DocumentSection =
    section && available.includes(section) ? section : available[0]
  const list = (
    <TabsList variant="bar" aria-label="Document sections">
      {showItems ? (
        <TabsTrigger value="items">
          <HugeiconsIcon icon={PackageIcon} aria-hidden="true" />
          Items
          <span className="text-muted-foreground tabular-nums">
            {document.lines.length}
          </span>
        </TabsTrigger>
      ) : null}
      {showActivity ? (
        <TabsTrigger value="activity">
          <HugeiconsIcon icon={Activity01Icon} aria-hidden="true" />
          Activity
        </TabsTrigger>
      ) : null}
      {showAccounting ? (
        <TabsTrigger value="accounting">
          <HugeiconsIcon icon={Book02Icon} aria-hidden="true" />
          Accounting
        </TabsTrigger>
      ) : null}
    </TabsList>
  )
  return (
    <Tabs
      value={shown}
      onValueChange={(value) => setSection(value as DocumentSection)}
      className="min-w-0"
    >
      <RecordPageTabs layout="page" list={list}>
        {showItems ? (
          <TabsContent value="items" className="mt-0">
            <DocumentLines document={document} />
          </TabsContent>
        ) : null}
        {showActivity ? (
          <TabsContent value="activity" className="mt-0">
            <div className="flex min-w-0 flex-col gap-4">
              {showDelivery ? (
                <DocumentDeliveryPanel
                  key={`${document.id}:${document.render_document_sha256 ?? "unavailable"}`}
                  document={document}
                  canExport={canExport}
                  canSend={canSend}
                  defaults={defaults}
                  onReload={onReload}
                />
              ) : null}
              {showBalance ? (
                <LiveBalances
                  documentId={document.id}
                  partyId={document.party_id}
                  customerSide={!SUPPLIER_TYPES.includes(document.doc_type)}
                />
              ) : null}
            </div>
          </TabsContent>
        ) : null}
        {showAccounting ? (
          <TabsContent value="accounting" className="mt-0">
            <DocumentEntries document={document} />
          </TabsContent>
        ) : null}
      </RecordPageTabs>
    </Tabs>
  )
}

/** Each line with its quantity, price and amount. */
function DocumentLines({ document }: { document: DocumentView }) {
  if (!document.lines.length)
    return <p className="py-3 text-sm text-muted-foreground">No item lines.</p>
  return (
    <ul className="flex min-w-0 flex-col divide-y divide-border">
      {document.lines.map((line) => {
        const [title, ...details] = lineIdentityLines(line)
        return (
          <li
            key={line.line_no}
            className="flex min-w-0 items-start justify-between gap-3 py-3 text-sm"
          >
            <span className="flex min-w-0 flex-col gap-1">
              <bdi className="font-medium break-words">
                {title ?? (line.memo || staffLabel(line.line_kind))}
              </bdi>
              {details[0] ? (
                <bdi className="truncate text-xs text-muted-foreground">
                  {details[0]}
                </bdi>
              ) : null}
              <span className="text-xs text-muted-foreground">
                <bdi dir="ltr">{lineQuantityLabel(line)}</bdi> ×{" "}
                <MoneyText value={line.unit_price} />
                {line.unit_cost ? (
                  <>
                    {" · Cost "}
                    <MoneyText value={line.unit_cost} />
                  </>
                ) : null}
              </span>
            </span>
            <span className="shrink-0 tabular-nums">
              <MoneyText value={line.line_amount} />
            </span>
          </li>
        )
      })}
    </ul>
  )
}

/** Staff only: how the record changed the books. */
function DocumentEntries({ document }: { document: DocumentView }) {
  return (
    <div className="flex min-w-0 flex-col gap-3">
      <p className="text-sm text-muted-foreground">
        Staff only. How this record changed the books.
      </p>
      <Table scrollHint>
        <TableCaption className="sr-only">Accounting entries</TableCaption>
        <TableHeader>
          <TableRow>
            <TableHead>Account</TableHead>
            <TableHead variant="records" numeric>
              Debit
            </TableHead>
            <TableHead variant="records" numeric>
              Credit
            </TableHead>
            <TableHead>Memo</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {document.journal_lines.map((line) => (
            <TableRow key={line.line_no}>
              <TableCell className="max-w-[10rem]">
                <span className="block truncate">{line.account_id}</span>
              </TableCell>
              <TableCell variant="records" numeric>
                <MoneyText value={line.debit} />
              </TableCell>
              <TableCell variant="records" numeric>
                <MoneyText value={line.credit} />
              </TableCell>
              <TableCell>{staffLabel(line.memo)}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  )
}
