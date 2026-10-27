import { HugeiconsIcon } from "@hugeicons/react"
import { CardExchange01Icon } from "@hugeicons/core-free-icons"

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
import { RecordStatusDot } from "@/features/money/register-parts"
import type {
  TradeInDocumentLink,
  TradeInRegisterRow,
  TradeInSortKey,
} from "@/lib/api-registers"
import type { RegisterSort } from "@/lib/register-state"

/**
 * The Trade-ins register's columns (the record sheet is in trade-in-sheet): every saved
 * trade-in with the customer, the value set against the sale, what the shop
 * bought and what the customer bought. A saved trade-in never changes here;
 * the sheet opens its purchase, its sale, its document and the customer.
 */

export const TRADE_IN_SORT_KEYS: readonly TradeInSortKey[] = [
  "date",
  "value",
  "number",
  "party",
]
export const DEFAULT_TRADE_IN_SORT: RegisterSort<TradeInSortKey> = "date_desc"
export const TRADE_IN_SORT_OPTIONS: readonly RegisterSortOption<TradeInSortKey>[] =
  [
    {
      key: "date",
      label: "Date",
      directions: ["Oldest first", "Newest first"],
      initial: "desc",
    },
    {
      key: "value",
      label: "Trade-in value",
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
      label: "Customer",
      directions: ["A to Z", "Z to A"],
      initial: "asc",
    },
  ]

type TradeInColumn =
  | "number"
  | "date"
  | "party"
  | "value"
  | "bought"
  | "sold"
  | "note"
  | "staff"
  | "status"
type OptionalTradeInColumn = Exclude<TradeInColumn, "number">
export const TRADE_IN_COLUMN_IDS: readonly TradeInColumn[] = [
  "number",
  "date",
  "party",
  "value",
  "bought",
  "sold",
  "note",
  "staff",
  "status",
]
export const OPTIONAL_TRADE_IN_COLUMNS: readonly RegisterColumnOption<OptionalTradeInColumn>[] =
  [
    { id: "date", label: "Date" },
    { id: "party", label: "Customer" },
    { id: "value", label: "Trade-in value" },
    { id: "bought", label: "Bought" },
    { id: "sold", label: "Sold" },
    { id: "note", label: "Note" },
    { id: "staff", label: "Saved by" },
    { id: "status", label: "Status" },
  ]
export const DEFAULT_HIDDEN_TRADE_IN_COLUMNS: readonly OptionalTradeInColumn[] =
  ["note", "staff"]

export function partyText(row: TradeInRegisterRow) {
  if (row.party_name) return row.party_name
  return row.party_id ? "Customer unavailable" : "—"
}

/**
 * The note typed when saving. Trade-ins saved without one used to store
 * “trade-in offset”; that placeholder shows as no note.
 */
export function tradeInNote(row: Pick<TradeInRegisterRow, "memo">) {
  const note = row.memo.trim()
  return note.toLocaleLowerCase() === "trade-in offset" ? "" : note
}

export function itemsText(link: TradeInDocumentLink) {
  return link.items.join(", ")
}

/** Every List column by id; the viewer's order and hidden set pick from it. */
export function tradeInColumns(
  onOpen: (row: TradeInRegisterRow) => void
): Record<TradeInColumn, RecordsTableColumn<TradeInRegisterRow>> {
  return {
    number: {
      id: "number",
      header: "Trade-in",
      sortKey: "number",
      cell: (row) => (
        <span className="flex max-w-40 min-w-0 items-center gap-2 sm:max-w-68 xl:max-w-88">
          <IconTile size="sm">
            <HugeiconsIcon icon={CardExchange01Icon} aria-hidden="true" />
          </IconTile>
          <Button
            type="button"
            variant="link"
            size="text-link"
            className="max-w-full min-w-0 shrink whitespace-nowrap"
            aria-label={`Show trade-in ${row.doc_number}`}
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
    party: {
      id: "party",
      header: "Customer",
      sortKey: "party",
      hideable: true,
      hideOnMobile: true,
      cell: (row) => <TextCell value={partyText(row)} />,
    },
    value: {
      id: "value",
      header: "Trade-in value",
      sortKey: "value",
      numeric: true,
      width: "money",
      hideable: true,
      cell: (row) => <MoneyText value={row.value} />,
      exportValue: (row) => numberCell(row.value),
    },
    bought: {
      id: "bought",
      header: "Bought",
      hideable: true,
      hideOnMobile: true,
      cell: (row) => <TextCell value={itemsText(row.purchase)} />,
    },
    sold: {
      id: "sold",
      header: "Sold",
      hideable: true,
      hideOnMobile: true,
      cell: (row) => <TextCell value={itemsText(row.sale)} />,
    },
    note: {
      id: "note",
      header: "Note",
      hideable: true,
      hideOnMobile: true,
      cell: (row) => <TextCell value={tradeInNote(row)} />,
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
