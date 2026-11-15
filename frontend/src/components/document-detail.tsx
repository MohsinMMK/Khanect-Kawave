import { HugeiconsIcon } from "@hugeicons/react"
import {
  ArrowDown01Icon,
  BookOpen01Icon,
  CircleQuestionMarkIcon,
  HashtagIcon,
  Money03Icon,
  MoneyReceive01Icon,
  MoneySend01Icon,
  Note01Icon,
  PrinterIcon,
  Wallet01Icon,
} from "@hugeicons/core-free-icons"
import { Link } from "@tanstack/react-router"

import { CopyableId } from "@/components/copyable-id"
import { DatabaseReadCell } from "@/components/database/database-cells"
import { DatabaseInlineTable } from "@/components/database/database-inline-table"
import type { DatabaseColumn } from "@/components/database/database-model"
import { MoneyText } from "@/components/money-text"
import { ReceiptCode } from "@/components/receipt-code"
import { StatusBadge } from "@/components/staff-status"
import { Button, buttonVariants } from "@/components/ui/button"
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible"
import {
  Popover,
  PopoverContent,
  PopoverTitle,
  PopoverTrigger,
} from "@/components/ui/popover"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import { DocumentLinesTable } from "@/features/documents/document-lines-table"
import { formatMoney, moneyEqual, sumMoney } from "@/lib/money"
import { documentDateFacts } from "@/lib/render-document-dates"
import { staffLabel } from "@/lib/staff-labels"
import type { DocumentView, JournalLineView, SettlementView } from "@/lib/types"
import { SectionTitle } from "@/components/workspace-heading"

/** Plain name of the record a return or cancellation came from. */
function originalDocumentName(docType: string): string {
  if (docType === "sale_return") return "original sale"
  if (docType === "purchase_return") return "original purchase"
  return "original record"
}

/** Money that moved with the record, named from the shop's side. */
function paymentLabel(docType: string): string {
  if (docType === "supplier_purchase") return "Paid to supplier"
  if (docType === "purchase_return") return "Refund from supplier"
  if (docType === "customer_purchase") return "Paid to customer"
  if (docType === "sale_return") return "Refunded to customer"
  return "Payment received"
}

function settlementMethod(item: SettlementView): string {
  return item.method === "on_account"
    ? "On account (original)"
    : staffLabel(item.method)
}

/** Money that moved with the record: how, how much, the terminal's slip. */
const PAYMENT_COLUMNS: DatabaseColumn<SettlementView>[] = [
  {
    id: "method",
    type: "text",
    label: "Method",
    icon: Wallet01Icon,
    width: 200,
    title: true,
    value: settlementMethod,
    cell: (item) => (
      <DatabaseReadCell>{settlementMethod(item)}</DatabaseReadCell>
    ),
  },
  {
    id: "amount",
    type: "money",
    label: "Amount",
    icon: Money03Icon,
    width: 140,
    numeric: true,
    money: true,
    format: (value) => formatMoney(String(value)),
    value: (item) => Number(item.amount),
    cell: (item) => (
      <DatabaseReadCell numeric>
        <MoneyText value={item.amount} />
      </DatabaseReadCell>
    ),
  },
  {
    id: "terminal_reference",
    type: "identifier",
    label: "Terminal ref",
    icon: HashtagIcon,
    width: 180,
    value: (item) => item.terminal_reference ?? "",
    cell: (item) => (
      <DatabaseReadCell>
        {item.terminal_reference ? <bdi>{item.terminal_reference}</bdi> : null}
      </DatabaseReadCell>
    ),
  },
]

/** How the record changed the books, one row per journal line. */
const JOURNAL_COLUMNS: DatabaseColumn<JournalLineView>[] = [
  {
    id: "account",
    type: "text",
    label: "Account",
    icon: BookOpen01Icon,
    width: 200,
    title: true,
    value: (line) => line.account_id,
    cell: (line) => (
      <DatabaseReadCell>
        <bdi className="truncate">{line.account_id}</bdi>
      </DatabaseReadCell>
    ),
  },
  {
    id: "debit",
    type: "money",
    label: "Debit",
    icon: MoneyReceive01Icon,
    width: 130,
    numeric: true,
    money: true,
    locked: true,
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
    value: (line) => staffLabel(line.memo),
    cell: (line) => (
      <DatabaseReadCell>{staffLabel(line.memo)}</DatabaseReadCell>
    ),
  },
]

export function DocumentDetail({
  document,
  partyName,
  shopName,
  onPrint,
  presentation = "embedded",
}: {
  document: DocumentView
  partyName?: string
  shopName?: string
  onPrint?: () => void
  presentation?: "embedded" | "page"
}) {
  const dates = documentDateFacts(document)
  const lineTotal = sumMoney(document.lines.map((line) => line.line_amount))
  const onAccountTotal = document.original_on_account
  const tenderTotal = sumMoney(
    document.settlements
      .filter((item) => item.method !== "on_account")
      .map((item) => item.amount)
  )
  const showOnAccount = !moneyEqual(onAccountTotal, "0.00")
  const showCost = document.lines.some(
    (line) => line.unit_cost != null && line.unit_cost !== ""
  )
  const showJournal = document.journal_lines.length > 0
  const taxNote = document.tax_applied
    ? "Not a tax invoice."
    : "No tax applied; not a tax invoice."
  return (
    <div className="flex flex-col gap-6">
      <p className="print-only font-heading text-xl">
        {shopName ?? "Khanect Kawave"}
      </p>
      <div className="grid min-w-0 gap-6 xl:grid-cols-2 xl:gap-8 print:grid-cols-2 print:gap-8">
        <section
          aria-label="Receipt details"
          className="flex min-w-0 flex-col gap-4"
        >
          <div className={presentation === "page" ? "print-only" : undefined}>
            <SectionTitle className="flex flex-wrap items-center gap-2">
              {document.doc_number}
              <StatusBadge value={document.doc_type} />
              <StatusBadge value={document.status} />
            </SectionTitle>
          </div>
          <div className="grid min-w-0 grid-cols-[minmax(0,3fr)_minmax(0,2fr)] items-start gap-x-4 xl:grid-cols-[minmax(0,1fr)_minmax(0,15rem)] print:grid-cols-[minmax(0,1fr)_auto] print:items-center">
            <dl className="flex min-w-0 flex-col gap-y-3 text-sm">
              <div className="flex min-w-0 flex-col gap-1">
                <dt className="text-muted-foreground">
                  {document.doc_type === "supplier_purchase"
                    ? "Supplier"
                    : "Customer or supplier"}
                </dt>
                <dd className="font-medium break-words">
                  {document.party_id ? (
                    <Button
                      variant="link"
                      size="text-link"
                      role="link"
                      className="justify-start text-start break-words whitespace-normal"
                      nativeButton={false}
                      render={
                        document.doc_type === "supplier_purchase" ? (
                          <Link
                            to="/suppliers"
                            search={{ supplier: document.party_id }}
                          />
                        ) : (
                          <Link
                            to="/parties/$partyId"
                            params={{ partyId: document.party_id }}
                          />
                        )
                      }
                    >
                      <bdi>{partyName ?? "View customer or supplier"}</bdi>
                    </Button>
                  ) : (
                    "No customer or supplier"
                  )}
                </dd>
              </div>
              <div className="flex min-w-0 flex-col items-start gap-1 print:flex-row print:flex-wrap print:items-baseline print:justify-between print:gap-2">
                <dt className="text-muted-foreground">Date</dt>
                <dd>
                  <bdi>{dates.transactionDate}</bdi>
                </dd>
                <dd className="text-muted-foreground">
                  {dates.transactionDateNote}
                </dd>
              </div>
              <div className="flex min-w-0 flex-col items-start gap-1 print:flex-row print:flex-wrap print:items-baseline print:justify-between print:gap-2">
                <dt className="text-muted-foreground">Saved at</dt>
                <dd>
                  <bdi>{dates.recordedAt}</bdi>
                </dd>
              </div>
              <div className="flex min-w-0 flex-wrap items-center gap-2 print:justify-between">
                <dt className="flex items-center gap-1 text-muted-foreground">
                  Status
                  <span className="no-print">
                    <Popover>
                      <Tooltip>
                        <TooltipTrigger
                          render={
                            <PopoverTrigger
                              render={
                                <Button
                                  type="button"
                                  variant="ghost"
                                  size="icon"
                                  aria-label="About this receipt"
                                />
                              }
                            />
                          }
                        >
                          <HugeiconsIcon
                            icon={CircleQuestionMarkIcon}
                            aria-hidden="true"
                          />
                        </TooltipTrigger>
                        <TooltipContent printHidden>
                          Saved means final (no longer a draft), not paid. Click
                          for receipt help.
                        </TooltipContent>
                      </Tooltip>
                      <PopoverContent align="start" printHidden>
                        <PopoverTitle>About this receipt</PopoverTitle>
                        <p>
                          Saved means this record is final and no longer a
                          draft. It does not mean it has been paid.
                        </p>
                        <p>
                          Print creates a receipt copy. Payments and
                          cancellations are separate actions.
                        </p>
                      </PopoverContent>
                    </Popover>
                  </span>
                </dt>
                <dd>
                  <StatusBadge value={document.status} />
                </dd>
              </div>
              <div className="flex min-w-0 flex-col items-start gap-1 print:flex-row print:items-baseline print:justify-between print:gap-2">
                <dt className="text-muted-foreground">Currency</dt>
                <dd>
                  <bdi>{document.currency}</bdi>
                </dd>
              </div>
              <div>
                <dt className="sr-only">Tax</dt>
                <dd className="text-muted-foreground">{taxNote}</dd>
              </div>
            </dl>
            <div className="min-w-0 self-start">
              <ReceiptCode value={document.doc_number} responsive />
            </div>
          </div>
          {document.memo ? (
            <p className="text-sm break-words">
              Memo: <bdi>{document.memo}</bdi>
            </p>
          ) : null}
          {document.offset_amount ? (
            <p className="text-sm">
              Offset <MoneyText value={document.offset_amount} />
            </p>
          ) : null}
          {document.originating_document_id ? (
            <div className="no-print flex flex-col gap-2 text-sm">
              <Link
                to="/documents/$documentId"
                params={{ documentId: document.originating_document_id }}
                className={buttonVariants({
                  variant: "link",
                  size: "text-link",
                })}
              >
                View {originalDocumentName(document.doc_type)}
              </Link>
              <CopyableId
                value={document.originating_document_id}
                label="Support reference"
              />
            </div>
          ) : null}
          {onPrint ? (
            <div className="no-print">
              <Button type="button" variant="outline" onClick={onPrint}>
                <HugeiconsIcon icon={PrinterIcon} data-icon="inline-start" />
                {document.doc_type === "supplier_purchase"
                  ? "Print purchase"
                  : "Print"}
              </Button>
            </div>
          ) : null}
        </section>
        <section
          aria-labelledby={`totals-${document.id}`}
          className="flex min-w-0 flex-col gap-3 text-sm"
        >
          <SectionTitle id={`totals-${document.id}`}>Totals</SectionTitle>
          <dl className="flex flex-col divide-y">
            <div className="flex items-baseline justify-between gap-4 py-3 first:pt-0">
              <dt>Line total</dt>
              <dd className="shrink-0 font-medium">
                <MoneyText value={lineTotal} />
              </dd>
            </div>
            <div className="flex items-baseline justify-between gap-4 py-3">
              <dt>{paymentLabel(document.doc_type)}</dt>
              <dd className="shrink-0">
                <MoneyText value={tenderTotal} />
              </dd>
            </div>
            {showOnAccount ? (
              <div className="flex items-baseline justify-between gap-4 py-3">
                <dt>Original on-account amount</dt>
                <dd className="shrink-0">
                  <MoneyText value={onAccountTotal} />
                </dd>
              </div>
            ) : null}
          </dl>
          {showOnAccount ? (
            <p className="text-sm text-muted-foreground">
              Recorded when saved; not what is still owed now.
            </p>
          ) : null}
        </section>
      </div>
      {/* Staff who may see cost see Unit cost on screen; paper never shows
          it (the record page prints this as the customer's copy). */}
      <div className="min-w-0 print:[&_[data-col=unit\_cost]]:hidden">
        <DocumentLinesTable document={document} cost={showCost} details="all" />
      </div>
      <section className="flex flex-col gap-3">
        <header className="flex flex-col gap-1">
          <SectionTitle>Payments</SectionTitle>
          <p className="text-sm text-muted-foreground">
            Terminal reference only. No card numbers stored.
          </p>
        </header>
        <DatabaseInlineTable
          label="Recorded payments"
          storageKey="kawave.documents.payments.views.v1"
          columns={PAYMENT_COLUMNS}
          rows={document.settlements}
          rowId={(item) => item.id}
          rowLabel={settlementMethod}
          empty="No payments recorded. Cash, card, bank transfer or on-account rows appear after saving."
          stackOnPhones
        />
      </section>
      {showJournal ? (
        <section className="no-print">
          <Collapsible>
            <CollapsibleTrigger
              render={
                <Button
                  variant="ghost"
                  size="sm"
                  className="group self-start"
                />
              }
            >
              Technical details · Accounting entries
              <HugeiconsIcon
                icon={ArrowDown01Icon}
                aria-hidden="true"
                className="group-aria-expanded:rotate-180"
              />
            </CollapsibleTrigger>
            <CollapsibleContent>
              <div className="mt-3 flex flex-col gap-3">
                <p className="text-sm text-muted-foreground">
                  Staff only. How this record changed the books.
                </p>
                <DatabaseInlineTable
                  label="Accounting entries"
                  storageKey="kawave.documents.journal.views.v1"
                  columns={JOURNAL_COLUMNS}
                  rows={document.journal_lines}
                  rowId={(line) => String(line.line_no)}
                  rowLabel={(line) => `Entry ${line.line_no}`}
                  empty="No accounting entries."
                  stackOnPhones
                />
              </div>
            </CollapsibleContent>
          </Collapsible>
        </section>
      ) : null}
    </div>
  )
}
