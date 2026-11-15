import {
  HashtagIcon,
  Money03Icon,
  PackageIcon,
  Tag01Icon,
} from "@hugeicons/core-free-icons"

import { CompactEmpty } from "@/components/compact-empty"
import { DatabaseReadCell } from "@/components/database/database-cells"
import { DatabaseInlineTable } from "@/components/database/database-inline-table"
import type { DatabaseColumn } from "@/components/database/database-model"
import { MoneyText } from "@/components/money-text"
import { StatusBadge } from "@/components/staff-status"
import { lineIdentityLines, lineQuantityLabel } from "@/lib/line-identity"
import { formatMoney } from "@/lib/money"
import { staffLabel } from "@/lib/staff-labels"
import type { DocumentView } from "@/lib/types"

type DocumentLine = DocumentView["lines"][number]

/** A line's name: its identity, else its memo, else its kind. */
function lineTitle(line: DocumentLine): string {
  const [title] = lineIdentityLines(line)
  return title ?? (line.memo || staffLabel(line.line_kind))
}

/** The Item column: the name, then its first detail or every detail. */
function itemColumn(details: "first" | "all"): DatabaseColumn<DocumentLine> {
  return {
    id: "item",
    label: "Item",
    icon: PackageIcon,
    width: 280,
    title: true,
    type: "text",
    sortable: true,
    value: lineTitle,
    // Always wrapped: the name reads in full, with its details.
    cell: (line) => {
      const rest = lineIdentityLines(line).slice(1)
      const shown = details === "all" ? rest : rest.slice(0, 1)
      return (
        <DatabaseReadCell wrapped>
          <span className="flex min-w-0 flex-col gap-1">
            <bdi className="font-medium break-words">{lineTitle(line)}</bdi>
            {shown.map((detail) => (
              <bdi
                key={detail}
                className={
                  details === "all"
                    ? "text-xs break-words text-muted-foreground"
                    : "truncate text-xs text-muted-foreground"
                }
              >
                {detail}
              </bdi>
            ))}
          </span>
        </DatabaseReadCell>
      )
    },
  }
}

/** Where the price came from ("Base price · override"), when it was saved. */
function priceSource(line: DocumentLine): string | null {
  if (!line.pricing) return null
  return `${line.pricing.source_label}${line.pricing.overridden ? " · override" : ""}`
}

/** Item, discount or account: a record's lines mix them. */
const KIND_COLUMN: DatabaseColumn<DocumentLine> = {
  id: "kind",
  label: "Kind",
  icon: Tag01Icon,
  width: 120,
  // Its choices are the kinds the record's lines hold.
  type: "select",
  sortable: true,
  value: (line) => staffLabel(line.line_kind),
  cell: (line) => (
    <DatabaseReadCell>
      <StatusBadge value={line.line_kind} />
    </DatabaseReadCell>
  ),
}

const AMOUNT_COLUMNS: DatabaseColumn<DocumentLine>[] = [
  {
    id: "quantity",
    label: "Quantity",
    icon: HashtagIcon,
    width: 120,
    type: "quantity",
    // The stock figure filters and sorts; the cell and download keep units.
    filterValue: (line) => line.quantity,
    compare: (a, b) => Number(a.quantity) - Number(b.quantity),
    sortable: true,
    value: (line) => lineQuantityLabel(line),
    cell: (line) => (
      <DatabaseReadCell>
        <bdi dir="ltr">{lineQuantityLabel(line)}</bdi>
      </DatabaseReadCell>
    ),
  },
  {
    id: "unit_price",
    label: "Unit price",
    icon: Tag01Icon,
    width: 130,
    type: "money",
    numeric: true,
    money: true,
    sortable: true,
    format: (value) => formatMoney(String(value)),
    value: (line) => Number(line.unit_price),
    cell: (line) => {
      const source = priceSource(line)
      return (
        <DatabaseReadCell numeric>
          <span className="flex max-w-full min-w-0 flex-col items-end gap-1">
            <MoneyText value={line.unit_price} />
            {source ? (
              <span className="text-end text-xs whitespace-normal text-muted-foreground">
                {source}
              </span>
            ) : null}
          </span>
        </DatabaseReadCell>
      )
    },
  },
  {
    id: "unit_cost",
    label: "Unit cost",
    icon: Money03Icon,
    width: 130,
    type: "money",
    numeric: true,
    money: true,
    sortable: true,
    format: (value) => formatMoney(String(value)),
    value: (line) => (line.unit_cost ? Number(line.unit_cost) : null),
    cell: (line) => (
      <DatabaseReadCell numeric>
        {line.unit_cost ? <MoneyText value={line.unit_cost} /> : null}
      </DatabaseReadCell>
    ),
  },
  {
    id: "amount",
    label: "Amount",
    icon: Money03Icon,
    width: 140,
    type: "money",
    numeric: true,
    money: true,
    sortable: true,
    format: (value) => formatMoney(String(value)),
    value: (line) => Number(line.line_amount),
    cell: (line) => (
      <DatabaseReadCell numeric>
        <MoneyText value={line.line_amount} />
      </DatabaseReadCell>
    ),
  },
]

const AMOUNTS_WITHOUT_COST = AMOUNT_COLUMNS.filter(
  (column) => column.id !== "unit_cost"
)

const ITEM_COLUMNS = { first: itemColumn("first"), all: itemColumn("all") }

/** One stable column list per choice, so views keep their references. */
const COLUMN_SETS = new Map<string, DatabaseColumn<DocumentLine>[]>()

function lineColumns(
  details: "first" | "all",
  kind: boolean,
  cost: boolean
): DatabaseColumn<DocumentLine>[] {
  const key = `${details}:${kind}:${cost}`
  let columns = COLUMN_SETS.get(key)
  if (!columns) {
    columns = [
      ITEM_COLUMNS[details],
      ...(kind ? [KIND_COLUMN] : []),
      ...(cost ? AMOUNT_COLUMNS : AMOUNTS_WITHOUT_COST),
    ]
    COLUMN_SETS.set(key, columns)
  }
  return columns
}

/**
 * A posted document's item lines on the shared inline table (Item,
 * Quantity, Unit price with its price source, Unit cost where a line
 * recorded one, Amount). `details="all"` lists every identity detail.
 * `kind` adds the Kind column, on by default with `details="all"` (a saved
 * record's copy, where discount and account lines sit beside items).
 * `cost={false}` leaves Unit cost out, for a record staff may show the
 * customer (the invoice's own record); the server already leaves cost out
 * for cashiers.
 */
export function DocumentLinesTable({
  document,
  cost = true,
  details = "first",
  kind = details === "all",
  storageKey = "kawave.documents.lines.views.v1",
}: {
  document: DocumentView
  cost?: boolean
  /** "all" lists every identity detail (each IMEI, the item code). */
  details?: "first" | "all"
  /** Show each line's kind (item, discount, account). */
  kind?: boolean
  /** Where this browser keeps the table's column choices. */
  storageKey?: string
}) {
  if (!document.lines.length)
    return <CompactEmpty kind="nothing-yet">No item lines.</CompactEmpty>
  return (
    <DatabaseInlineTable
      label="Items"
      storageKey={storageKey}
      columns={lineColumns(details, kind, cost)}
      rows={document.lines}
      rowId={(line) => String(line.line_no)}
      rowLabel={lineTitle}
      empty="No item lines."
      // The record's lines are loaded whole: the column menu's sort orders
      // them here.
      sortInBrowser
      stackOnPhones
    />
  )
}
