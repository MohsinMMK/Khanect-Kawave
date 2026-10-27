import { HugeiconsIcon } from "@hugeicons/react"
import { MoneyReceive01Icon, MoneySend01Icon } from "@hugeicons/core-free-icons"

import { IconTile } from "@/components/icon-tile"
import { MoneyText } from "@/components/money-text"
import { numberCell } from "@/lib/export-table"
import type { RecordsTableColumn } from "@/components/records-table"
import { TextCell } from "@/components/register-cells"
import type {
  RegisterColumnOption,
  RegisterSortOption,
} from "@/components/register-display-menu"
import { Button } from "@/components/ui/button"
import { formatBusinessDate } from "@/lib/qatar"
import type {
  PaymentKind,
  PaymentRegisterRow,
  PaymentSortKey,
} from "@/lib/api-registers"
import { staffLabel } from "@/lib/staff-labels"
import type { RegisterSort } from "@/lib/register-state"
import { methodsText } from "./register-state"
import { RecordStatusDot } from "./register-parts"

/**
 * The Payments register's columns (the record sheet is in payment-sheet): every customer
 * payment, deposit and refund, and every supplier payment, advance and
 * refund, as saved. A saved payment never changes here; the sheet opens its
 * document, the customer or supplier, and the documents it paid.
 */

const KIND_LABELS: Record<PaymentKind, string> = {
  customer_receipt: "Customer payment",
  customer_deposit: "Customer deposit",
  customer_deposit_refund: "Deposit refund",
  supplier_payment: "Supplier payment",
  supplier_advance: "Supplier advance",
  supplier_advance_refund: "Advance refund",
}

export function paymentKindLabel(kind: PaymentKind) {
  return KIND_LABELS[kind] ?? staffLabel(kind)
}

export function isCustomerPayment(kind: PaymentKind) {
  return kind.startsWith("customer_")
}

export const PAYMENT_KIND_OPTIONS = (
  Object.keys(KIND_LABELS) as PaymentKind[]
).map((kind) => ({ value: kind, label: KIND_LABELS[kind] }))

/** Customer-side types, the only ones a cashier sees. */
export const CUSTOMER_PAYMENT_KIND_OPTIONS = PAYMENT_KIND_OPTIONS.filter(
  (option) => isCustomerPayment(option.value)
)

export const PAYMENT_SORT_KEYS: readonly PaymentSortKey[] = [
  "date",
  "amount",
  "number",
  "party",
]
export const DEFAULT_PAYMENT_SORT: RegisterSort<PaymentSortKey> = "date_desc"
export const PAYMENT_SORT_OPTIONS: readonly RegisterSortOption<PaymentSortKey>[] =
  [
    {
      key: "date",
      label: "Date",
      directions: ["Oldest first", "Newest first"],
      initial: "desc",
    },
    {
      key: "amount",
      label: "Amount",
      directions: ["Lowest first", "Highest first"],
      initial: "desc",
    },
    {
      key: "number",
      label: "Number",
      directions: ["First to last", "Last to first"],
      initial: "desc",
    },
    {
      key: "party",
      label: "Customer or supplier",
      directions: ["A to Z", "Z to A"],
      initial: "asc",
    },
  ]

type PaymentColumn =
  | "number"
  | "date"
  | "type"
  | "party"
  | "amount"
  | "method"
  | "covers"
  | "note"
  | "staff"
  | "status"
type OptionalPaymentColumn = Exclude<PaymentColumn, "number">
export const PAYMENT_COLUMN_IDS: readonly PaymentColumn[] = [
  "number",
  "date",
  "type",
  "party",
  "amount",
  "method",
  "covers",
  "note",
  "staff",
  "status",
]
export const OPTIONAL_PAYMENT_COLUMNS: readonly RegisterColumnOption<OptionalPaymentColumn>[] =
  [
    { id: "date", label: "Date" },
    { id: "type", label: "Type" },
    { id: "party", label: "Customer or supplier" },
    { id: "amount", label: "Amount" },
    { id: "method", label: "Paid by" },
    { id: "covers", label: "Paid for" },
    { id: "note", label: "Note" },
    { id: "staff", label: "Saved by" },
    { id: "status", label: "Status" },
  ]
export const DEFAULT_HIDDEN_PAYMENT_COLUMNS: readonly OptionalPaymentColumn[] =
  ["staff"]

export function partyText(row: PaymentRegisterRow) {
  if (row.party_name) return row.party_name
  return row.party_id
    ? isCustomerPayment(row.doc_type)
      ? "Customer unavailable"
      : "Supplier unavailable"
    : "—"
}

function coversText(row: PaymentRegisterRow) {
  return row.applied_to.map((applied) => applied.doc_number).join(", ")
}

/** Every List column by id; the viewer's order and hidden set pick from it. */
export function paymentColumns(
  onOpen: (row: PaymentRegisterRow) => void
): Record<PaymentColumn, RecordsTableColumn<PaymentRegisterRow>> {
  return {
    number: {
      id: "number",
      header: "Payment",
      sortKey: "number",
      cell: (row) => (
        <span className="flex max-w-40 min-w-0 items-center gap-2 sm:max-w-68 xl:max-w-88">
          <IconTile size="sm">
            <HugeiconsIcon
              icon={
                row.direction === "in" ? MoneyReceive01Icon : MoneySend01Icon
              }
              aria-hidden="true"
            />
          </IconTile>
          <Button
            type="button"
            variant="link"
            size="text-link"
            className="max-w-full min-w-0 shrink whitespace-nowrap"
            aria-label={`Show payment ${row.doc_number}`}
            title={row.doc_number}
            onClick={() => onOpen(row)}
          >
            <bdi className="min-w-0 truncate">{row.doc_number}</bdi>
          </Button>
        </span>
      ),
    },
    date: {
      id: "date",
      header: "Date",
      sortKey: "date",
      hideable: true,
      hideOnMobile: true,
      cell: (row) => formatBusinessDate(row.transaction_date),
    },
    type: {
      id: "type",
      header: "Type",
      hideable: true,
      hideOnMobile: true,
      cell: (row) => paymentKindLabel(row.doc_type),
    },
    party: {
      id: "party",
      header: "Customer or supplier",
      sortKey: "party",
      hideable: true,
      hideOnMobile: true,
      cell: (row) => <TextCell value={partyText(row)} />,
    },
    amount: {
      id: "amount",
      header: "Amount",
      sortKey: "amount",
      numeric: true,
      width: "money",
      hideable: true,
      cell: (row) => <MoneyText value={row.amount} />,
      exportValue: (row) => numberCell(row.amount),
    },
    method: {
      id: "method",
      header: "Paid by",
      hideable: true,
      hideOnMobile: true,
      cell: (row) => methodsText(row.methods),
    },
    covers: {
      id: "covers",
      header: "Paid for",
      hideable: true,
      hideOnMobile: true,
      cell: (row) => <TextCell value={coversText(row)} />,
    },
    note: {
      id: "note",
      header: "Note",
      hideable: true,
      hideOnMobile: true,
      cell: (row) => <TextCell value={row.memo} />,
    },
    staff: {
      id: "staff",
      header: "Saved by",
      hideable: true,
      hideOnMobile: true,
      cell: (row) => <TextCell value={row.staff_name} />,
    },
    status: {
      id: "status",
      header: "Status",
      kind: "status",
      hideable: true,
      cell: (row) => <RecordStatusDot status={row.status} />,
    },
  }
}
