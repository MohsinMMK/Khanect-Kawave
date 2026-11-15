import { useQuery } from "@tanstack/react-query"
import {
  CheckmarkCircle02Icon,
  HashtagIcon,
  Money03Icon,
  PackageIcon,
  Tag01Icon,
} from "@hugeicons/core-free-icons"

import { DatabaseReadCell } from "@/components/database/database-cells"
import { DatabaseInlineTable } from "@/components/database/database-inline-table"
import type { DatabaseColumn } from "@/components/database/database-model"
import { MoneyText } from "@/components/money-text"
import { QueryGate } from "@/components/query-state"
import { Badge } from "@/components/ui/badge"
import { fetchSalesWorkItem } from "@/lib/api"
import { displayQuantity, formatMoney } from "@/lib/money"
import { keys } from "@/lib/query-keys"
import type { SalesWorkItem, SalesWorkLine } from "@/lib/types"

function lineQuantity(line: SalesWorkLine): string {
  const unit = line.pack_symbol ?? line.base_unit_symbol
  return `${displayQuantity(line.transaction_quantity ?? line.quantity)}${
    unit ? ` ${unit}` : ""
  }`
}

function lineRemaining(line: SalesWorkLine): string {
  const unit = line.base_unit_symbol
  return `${displayQuantity(line.remaining_quantity)}${unit ? ` ${unit}` : ""}`
}

/** The peek's line facts as columns: nothing the peek does not show. */
function quoteLineColumns(closed: boolean): DatabaseColumn<SalesWorkLine>[] {
  const columns: DatabaseColumn<SalesWorkLine>[] = [
    {
      id: "item",
      label: "Item",
      icon: PackageIcon,
      width: 280,
      title: true,
      type: "text",
      value: (line) => line.item_name,
      cell: (line) => (
        <DatabaseReadCell wrapped>
          <span className="flex min-w-0 flex-col gap-1">
            <bdi className="font-medium break-words">{line.item_name}</bdi>
            {line.sku ? (
              <bdi className="truncate text-xs text-muted-foreground">
                {line.sku}
              </bdi>
            ) : null}
          </span>
        </DatabaseReadCell>
      ),
    },
    {
      id: "quantity",
      label: "Quantity",
      icon: HashtagIcon,
      width: 120,
      type: "quantity",
      value: (line) => Number(line.transaction_quantity ?? line.quantity),
      preview: lineQuantity,
      cell: (line) => (
        <DatabaseReadCell>
          <bdi dir="ltr">{lineQuantity(line)}</bdi>
        </DatabaseReadCell>
      ),
    },
    {
      id: "unit_price",
      label: "Unit price",
      icon: Tag01Icon,
      width: 150,
      type: "money",
      numeric: true,
      money: true,
      format: (value) => formatMoney(String(value)),
      value: (line) => Number(line.unit_price),
      cell: (line) => (
        <DatabaseReadCell numeric>
          <span className="flex max-w-full min-w-0 flex-col items-end gap-1">
            <MoneyText value={line.unit_price} />
            {line.price_changed ? (
              <span className="text-end text-xs whitespace-normal text-muted-foreground">
                now{" "}
                {line.current_unit_price ? (
                  <MoneyText value={line.current_unit_price} />
                ) : (
                  "no saved price"
                )}
              </span>
            ) : null}
          </span>
        </DatabaseReadCell>
      ),
    },
    {
      id: "remaining",
      label: "Remaining",
      icon: HashtagIcon,
      width: 120,
      type: "quantity",
      value: (line) => Number(line.remaining_quantity),
      preview: lineRemaining,
      cell: (line) => (
        <DatabaseReadCell>
          <bdi dir="ltr">{lineRemaining(line)}</bdi>
        </DatabaseReadCell>
      ),
    },
  ]
  if (!closed)
    columns.push({
      id: "availability",
      label: "Availability",
      icon: CheckmarkCircle02Icon,
      width: 150,
      // The reason is the server's own words, so the column reads as text.
      type: "text",
      value: (line) =>
        Number(line.remaining_quantity) > 0
          ? line.available
            ? "Available now"
            : (line.availability_reason ?? "Unavailable")
          : "",
      cell: (line) => (
        <DatabaseReadCell>
          {Number(line.remaining_quantity) > 0 ? (
            <Badge variant={line.available ? "secondary" : "destructive"}>
              {line.available
                ? "Available now"
                : (line.availability_reason ?? "Unavailable")}
            </Badge>
          ) : null}
        </DatabaseReadCell>
      ),
    })
  columns.push({
    id: "amount",
    label: "Amount",
    icon: Money03Icon,
    width: 140,
    type: "money",
    numeric: true,
    money: true,
    format: (value) => formatMoney(String(value)),
    value: (line) => Number(line.line_amount),
    cell: (line) => (
      <DatabaseReadCell numeric>
        <MoneyText value={line.line_amount} />
      </DatabaseReadCell>
    ),
  })
  return columns
}

const OPEN_COLUMNS = quoteLineColumns(false)
const CLOSED_COLUMNS = quoteLineColumns(true)

function isClosed(work: SalesWorkItem): boolean {
  return work.status === "fulfilled" || work.status === "cancelled"
}

/**
 * A loaded quote's item lines as a small read-only table: under its
 * register row and in the record's Items section. Lines change in the
 * quote's editor, never here.
 */
export function QuoteLinesTable({ work }: { work: SalesWorkItem }) {
  return (
    <DatabaseInlineTable
      label="Quote lines"
      storageKey="kawave.quotes.lines.views.v1"
      columns={isClosed(work) ? CLOSED_COLUMNS : OPEN_COLUMNS}
      rows={work.lines}
      rowId={(line) => line.id}
      rowLabel={(line) => line.item_name}
      empty="No item lines."
      stackOnPhones
    />
  )
}

/**
 * A quote's (or a held sale's) item lines, unfolded under its register
 * row: the record's Items (same query).
 */
export function QuoteLinesDetail({ workId }: { workId: string }) {
  const work = useQuery({
    queryKey: keys.salesWorkItem(workId),
    queryFn: () => fetchSalesWorkItem(workId),
  })
  return (
    <QueryGate
      isPending={work.isPending}
      error={work.error}
      onRetry={() => void work.refetch()}
      isRetrying={work.isFetching}
      recovery="The lines could not be loaded. Check the connection and try again."
    >
      {work.data ? <QuoteLinesTable work={work.data} /> : null}
    </QueryGate>
  )
}
