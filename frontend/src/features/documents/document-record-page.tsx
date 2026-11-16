import { useMemo, useState, type ReactElement, type ReactNode } from "react"
import { useQuery } from "@tanstack/react-query"
import { Link, useNavigate } from "@tanstack/react-router"
import { HugeiconsIcon } from "@hugeicons/react"
import {
  Activity01Icon,
  ArrowTurnBackwardIcon,
  Book02Icon,
  BookOpen01Icon,
  File01Icon,
  Invoice01Icon,
  Link01Icon,
  MoneyReceive01Icon,
  MoneySend01Icon,
  Note01Icon,
  PackageIcon,
  PrinterIcon,
  UndoIcon,
  UserCircleIcon,
  UserIcon,
} from "@hugeicons/core-free-icons"

import { CopyableId } from "@/components/copyable-id"
import { DocumentDetail } from "@/components/document-detail"
import { IconTile } from "@/components/icon-tile"
import { MoneyText } from "@/components/money-text"
import {
  NotAdded,
  RecordRow,
  RecordSection,
  RecordSections,
} from "@/components/record-profile"
import {
  DatabaseReadCell,
  OptionChip,
} from "@/components/database/database-cells"
import { DatabaseInlineTable } from "@/components/database/database-inline-table"
import type { DatabaseColumn } from "@/components/database/database-model"
import { DatabasePageTitle } from "@/components/database/database-page"
import { databaseTone } from "@/components/database/database-status"
import {
  RecordPage,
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
  ShowOnCalendarItem,
  type RecordActionDefinition,
} from "@/components/record-sheet-parts"
import { Button, buttonVariants } from "@/components/ui/button"
import { DatabasePageBody } from "@/components/ui/database"
import {
  DropdownMenuGroup,
  DropdownMenuItem,
} from "@/components/ui/dropdown-menu"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import {
  INVOICE_LAYOUT_STORAGE_KEY,
  usePrintSetup,
} from "@/features/invoices/invoice-panel-model"
import { viewCustomerLink } from "@/features/invoices/invoice-links"
import { registerBusinessDay } from "@/features/invoices/invoice-register"
import { PrintSettingsNotice } from "@/features/invoices/print-settings-notice"
import { statusTone } from "@/lib/status-tones"
import { RecordActionsMenu } from "@/features/sales-documents/record-actions-menu"
import { copyRecordLink } from "@/features/sales-documents/record-link"
import { fetchAccounts, fetchDocument, fetchParty } from "@/lib/api"
import { useAuth } from "@/lib/auth"
import { isCancelledDocument, isReversibleDocType } from "@/lib/document-status"
import { formatMoney, moneyEqual, sumMoney } from "@/lib/money"
import { can } from "@/lib/permissions"
import { keys } from "@/lib/query-keys"
import { documentDateFacts } from "@/lib/render-document-dates"
import { staffLabel } from "@/lib/staff-labels"
import type { DocumentView } from "@/lib/types"
import { DocumentDeliveryPanel } from "./document-delivery-panel"
import { DocumentLinesTable } from "./document-lines-table"
import { LiveBalances } from "./live-balances"
import { ReverseDocumentSheet } from "./reverse-document-sheet"

/*
 * The full page (`/documents/<id>`) of a saved record that has no page of
 * its own: a sale return, a credit note, a payment, deposit or advance, an
 * expense, a cash movement or an opening balance. Laid out like the
 * customer's (`RecordPage`): a database page (the number, read only, the
 * one-tap actions and every detail) on the left; Items, Activity (PDF, email and balances) and the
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
  cash_movement: "Bank deposit or withdrawal",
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

const DOCUMENT_ACTIONS: readonly RecordActionDefinition<DocumentAction>[] = [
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
  // where it was made; returns, credit notes and warranty records never
  // undo (the server refuses them).
  const canUndo = Boolean(
    can(user, "document_reverse") &&
    isReversibleDocType(document.doc_type) &&
    !isCancelledDocument(document) &&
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

  // Only a return has a drawer (the invoice peek); `view=returns` opens
  // the register's Returns view.
  const headerActions = (
    <RecordActionsMenu
      label={`More for ${document.doc_number}`}
      place="page"
      layout="page"
      showLayout={isReturn && sheetLayout.showMenu}
      onLayoutChange={(layout) => {
        sheetLayout.setLayout(layout)
        if (layout === "drawer")
          void navigate({
            to: "/invoices",
            search: { view: "returns", invoice: document.id },
            replace: true,
          })
      }}
    >
      <DropdownMenuGroup>
        <DropdownMenuItem
          onClick={() => void copyRecordLink(`/documents/${document.id}`)}
        >
          <HugeiconsIcon icon={Link01Icon} aria-hidden="true" />
          Copy link
        </DropdownMenuItem>
        <DropdownMenuItem onClick={() => window.print()}>
          <HugeiconsIcon icon={PrinterIcon} aria-hidden="true" />
          Print
        </DropdownMenuItem>
        <ShowOnCalendarItem day={registerBusinessDay(document)} />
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
              <HugeiconsIcon icon={Invoice01Icon} aria-hidden="true" />
              {`View ${originalWord}`}
            </DropdownMenuItem>
          ) : null}
          {document.party_id ? (
            <DropdownMenuItem render={partyLink(side, document.party_id)}>
              <HugeiconsIcon icon={UserIcon} aria-hidden="true" />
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
            <HugeiconsIcon icon={UndoIcon} aria-hidden="true" />
            Undo
          </DropdownMenuItem>
        </DropdownMenuGroup>
      ) : null}
    </RecordActionsMenu>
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
          <DatabasePageBody>
            <h1 className="sr-only">{document.doc_number}</h1>
            <div className="flex min-w-0 flex-col gap-6">
              <StaleRecordAlert query={query} noun={label.toLowerCase()} />
              <div className="flex flex-col gap-4">
                <DatabasePageTitle
                  leading={
                    <IconTile size="hero">
                      <HugeiconsIcon icon={icon} aria-hidden="true" />
                    </IconTile>
                  }
                  value={document.doc_number}
                  label={`${label} number`}
                />
                <div className="ps-6">
                  <RecordActionChips
                    label={isReturn ? "Return actions" : "Document actions"}
                    actions={DOCUMENT_ACTIONS}
                    defaults={DEFAULT_DOCUMENT_ACTIONS}
                    storageKey={ACTIONS_STORAGE_KEY}
                    words={ACTION_PICKER_WORDS}
                    chip={chip}
                    rows
                  />
                </div>
              </div>
              <PrintSettingsNotice settings={print.settings} />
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
            </div>
          </DatabasePageBody>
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
  // A cancel keeps the record posted beside a posted reversal.
  const status = isCancelledDocument(document) ? "reversed" : document.status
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
      <RecordSection title={title}>
        <RecordRow label={PARTY_WORDS[side]}>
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
        <RecordRow label="Status">
          <OptionChip
            option={{
              value: status,
              label: staffLabel(status),
              tone: databaseTone(statusTone("bill", status)),
            }}
          />
        </RecordRow>
        <RecordRow label="Date">
          <bdi>{dates.transactionDate}</bdi>
        </RecordRow>
        <RecordRow label="Saved">
          <bdi>{dates.recordedAt}</bdi>
        </RecordRow>
        {total !== null ? (
          <RecordRow label="Total">
            <MoneyText value={total} />
          </RecordRow>
        ) : null}
        {document.offset_amount ? (
          <RecordRow label="Offset">
            <MoneyText value={document.offset_amount} />
          </RecordRow>
        ) : null}
        {document.originating_document_id ? (
          <RecordRow label="Original">
            <Link
              to="/documents/$documentId"
              params={{ documentId: document.originating_document_id }}
              className={link}
            >
              {`View ${originalWord}`}
            </Link>
          </RecordRow>
        ) : null}
        <RecordRow label="Tax">
          {document.tax_applied
            ? "Not a tax invoice"
            : "No tax applied; not a tax invoice"}
        </RecordRow>
        <RecordRow label="Notes">
          {document.memo.trim() ? (
            <span className="whitespace-pre-line">{document.memo}</span>
          ) : (
            <NotAdded />
          )}
        </RecordRow>
      </RecordSection>
      <RecordSection title={paymentSectionTitle(document.doc_type)}>
        {document.settlements.length ? (
          document.settlements.map((settlement) => (
            <RecordRow
              key={settlement.id}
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
          <RecordRow label="Paid">
            <NotAdded>No payments recorded</NotAdded>
          </RecordRow>
        )}
        {!moneyEqual(onAccount, "0.00") ? (
          <RecordRow label="On account when saved">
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
    <TabsList variant="scroll" aria-label="Document sections">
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
            {/* The full record names each line's kind, as its paper copy does. */}
            <DocumentLinesTable document={document} kind />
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

type DocumentJournalLine = DocumentView["journal_lines"][number]

const ENTRY_AMOUNT_COLUMNS: DatabaseColumn<DocumentJournalLine>[] = [
  {
    id: "debit",
    type: "money",
    label: "Debit",
    icon: MoneyReceive01Icon,
    width: 130,
    numeric: true,
    money: true,
    locked: true,
    sortable: true,
    format: (value) => formatMoney(String(value)),
    value: (line) => Number(line.debit),
    cell: (line) => (
      <DatabaseReadCell numeric>
        <MoneyText value={line.debit} />
      </DatabaseReadCell>
    ),
  },
  {
    id: "credit",
    type: "money",
    label: "Credit",
    icon: MoneySend01Icon,
    width: 130,
    numeric: true,
    money: true,
    locked: true,
    sortable: true,
    format: (value) => formatMoney(String(value)),
    value: (line) => Number(line.credit),
    cell: (line) => (
      <DatabaseReadCell numeric>
        <MoneyText value={line.credit} />
      </DatabaseReadCell>
    ),
  },
  {
    id: "memo",
    type: "text",
    label: "Memo",
    icon: Note01Icon,
    width: 220,
    sortable: true,
    value: (line) => staffLabel(line.memo),
    cell: (line, wrapped) => (
      <DatabaseReadCell wrapped={wrapped}>
        {staffLabel(line.memo)}
      </DatabaseReadCell>
    ),
  },
]

/**
 * The entry columns. `accountLabel` names each account by its code and
 * name from the chart of accounts, or keeps the account id while the chart
 * loads or cannot be read.
 */
function entryColumns(
  accountLabel: (accountId: string) => string
): DatabaseColumn<DocumentJournalLine>[] {
  return [
    {
      id: "account",
      type: "text",
      label: "Account",
      icon: BookOpen01Icon,
      width: 200,
      title: true,
      sortable: true,
      value: (line) => accountLabel(line.account_id),
      cell: (line) => (
        <DatabaseReadCell>{accountLabel(line.account_id)}</DatabaseReadCell>
      ),
    },
    ...ENTRY_AMOUNT_COLUMNS,
  ]
}

/** Staff only: how the record changed the books. */
function DocumentEntries({ document }: { document: DocumentView }) {
  const accounts = useQuery({ queryKey: keys.accounts, queryFn: fetchAccounts })
  const chart = accounts.data
  const columns = useMemo(() => {
    const names = new Map(
      (chart ?? []).map((account) => [
        account.id,
        `${account.code} ${account.name}`,
      ])
    )
    return entryColumns((accountId) => names.get(accountId) ?? accountId)
  }, [chart])
  return (
    <div className="flex min-w-0 flex-col gap-3">
      <p className="text-sm text-muted-foreground">
        Staff only. How this record changed the books.
      </p>
      <DatabaseInlineTable
        label="Accounting entries"
        storageKey="kawave.documents.entries.views.v1"
        columns={columns}
        rows={document.journal_lines}
        rowId={(line) => String(line.line_no)}
        rowLabel={(line) => `Entry ${line.line_no}`}
        empty="No entries."
        stackOnPhones
      />
    </div>
  )
}
