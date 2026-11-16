import { useNavigate } from "@tanstack/react-router"
import { HugeiconsIcon } from "@hugeicons/react"
import {
  Calendar03Icon,
  CheckmarkCircle02Icon,
  File02Icon,
  HashtagIcon,
  Money03Icon,
} from "@hugeicons/core-free-icons"

import { DatabaseReadCell } from "@/components/database/database-cells"
import { DatabaseInlineTable } from "@/components/database/database-inline-table"
import type { DatabaseColumn } from "@/components/database/database-model"
import { MoneyText } from "@/components/money-text"
import { QueryGate } from "@/components/query-state"
import { Button } from "@/components/ui/button"
import { formatMoney } from "@/lib/money"
import { formatBusinessDate } from "@/lib/shop-time"

import { useCustomerDocumentEntries } from "./customer-document-entries"

import {
  STATUS_OPTIONS,
  customerDocumentsEmpty,
  customerRow,
  usePartyActivityRows,
  type PartyDocumentRow,
  type PartyDocumentsMore,
} from "./party-document-rows"

/** The peeks' document facts as columns: nothing the peeks do not show. */
const COLUMNS: DatabaseColumn<PartyDocumentRow>[] = [
  {
    id: "document",
    label: "Document",
    icon: File02Icon,
    type: "identifier",
    width: 220,
    title: true,
    sortable: true,
    value: (row) => row.number,
    cell: (row) => (
      <DatabaseReadCell>
        <span className="flex min-w-0 items-center gap-2">
          <HugeiconsIcon
            icon={row.icon}
            aria-hidden="true"
            className="size-4 shrink-0 text-foreground/65"
          />
          <span className="flex min-w-0 flex-col">
            <bdi className="truncate font-medium">{row.number}</bdi>
            <span className="truncate text-xs text-muted-foreground">
              {row.kind}
            </span>
          </span>
        </span>
      </DatabaseReadCell>
    ),
  },
  {
    id: "date",
    label: "Date",
    icon: Calendar03Icon,
    type: "date",
    width: 130,
    sortable: true,
    // The shop day itself, so sorting and date rules read the calendar.
    value: (row) => row.day,
    cell: (row) => (
      <DatabaseReadCell>
        {row.day ? formatBusinessDate(row.day) : null}
      </DatabaseReadCell>
    ),
  },
  {
    id: "items",
    label: "Items",
    icon: HashtagIcon,
    type: "quantity",
    width: 90,
    numeric: true,
    sortable: true,
    value: (row) => row.items,
    cell: (row) => (
      <DatabaseReadCell numeric>
        {row.items === null ? null : String(row.items)}
      </DatabaseReadCell>
    ),
  },
  {
    id: "status",
    label: "Status",
    icon: CheckmarkCircle02Icon,
    type: "status",
    options: STATUS_OPTIONS,
    width: 150,
    sortable: true,
    value: (row) => row.statusText || null,
    cell: (row) => <DatabaseReadCell>{row.status}</DatabaseReadCell>,
  },
  {
    id: "total",
    label: "Total",
    icon: Money03Icon,
    type: "money",
    width: 140,
    numeric: true,
    sortable: true,
    money: true,
    // Invoices, returns, quotes, purchases and cancelled documents share
    // this column, so no Sum or Average: any one figure would read as a
    // false total.
    noSum: true,
    format: (value) => formatMoney(String(value)),
    value: (row) => (row.total === null ? null : Number(row.total)),
    cell: (row) => (
      <DatabaseReadCell numeric>
        {row.total === null ? null : <MoneyText value={row.total} />}
      </DatabaseReadCell>
    ),
  },
]

/**
 * A party's documents as the shared inline table: typed columns (the
 * column menu sorts and filters the loaded rows), stacked rows on phones
 * and Show older under the rows. Opening a row shows its document's or
 * quote's page unless `openInPlace` opens it over the screen and returns
 * true.
 */
export function PartyDocumentsTable({
  label,
  storageKey,
  rows,
  empty,
  more,
  openInPlace,
}: {
  label: string
  storageKey: string
  rows: readonly PartyDocumentRow[]
  empty: string
  more: PartyDocumentsMore | null
  openInPlace?: (row: PartyDocumentRow) => boolean
}) {
  const navigate = useNavigate()
  return (
    <DatabaseInlineTable
      label={label}
      storageKey={storageKey}
      columns={COLUMNS}
      rows={rows}
      rowId={(row) => row.key}
      rowLabel={(row) => `${row.kind} ${row.number}`}
      empty={empty}
      sortInBrowser
      stackOnPhones
      onOpen={(row) => {
        if (openInPlace?.(row)) return
        void (row.source.kind === "quote"
          ? navigate({
              to: "/quotes/$workId",
              params: { workId: row.source.row.id },
            })
          : navigate({
              to: "/documents/$documentId",
              params: { documentId: row.source.row.id },
            }))
      }}
      after={
        more ? (
          <div className="flex flex-col items-start gap-2 p-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={more.loading}
              onClick={more.onLoad}
            >
              {more.loading
                ? "Loading"
                : more.failed
                  ? "Try again"
                  : "Show older"}
            </Button>
            {more.failed ? (
              <p role="alert" className="text-sm text-destructive">
                Older documents could not be loaded. Check the connection and
                try again.
              </p>
            ) : null}
          </div>
        ) : null
      }
    />
  )
}

/**
 * A customer's invoices, returns, quotes and sales orders, unfolded under
 * the register row: the peek's Documents (same queries), newest first.
 */
export function CustomerDocumentsDetail({ partyId }: { partyId: string }) {
  const {
    entries,
    pending,
    failed,
    moreFailed,
    hasMore,
    loadingMore,
    loadMore,
  } = useCustomerDocumentEntries(partyId)
  return (
    <QueryGate
      isPending={pending}
      error={failed?.error ?? null}
      onRetry={() => void failed?.refetch()}
      isRetrying={failed?.isFetching ?? false}
      recovery="Documents could not be loaded. Check the connection and try again."
    >
      <PartyDocumentsTable
        label="Customer documents"
        storageKey="kawave.customers.documents.views.v1"
        rows={entries.map(customerRow)}
        empty={customerDocumentsEmpty({ hasMore, moreFailed })}
        more={
          hasMore
            ? { loading: loadingMore, failed: moreFailed, onLoad: loadMore }
            : null
        }
      />
    </QueryGate>
  )
}

/**
 * A supplier's documents (purchases, returns, payments), unfolded under
 * the register row: the peek's Transaction history (same pages, same
 * queries), newest first, with older pages added below.
 */
export function SupplierDocumentsDetail({ partyId }: { partyId: string }) {
  const activity = usePartyActivityRows(partyId)
  return (
    <QueryGate
      isPending={activity.pending}
      error={activity.failed?.error ?? null}
      onRetry={() => void activity.failed?.refetch()}
      isRetrying={activity.failed?.isFetching ?? false}
      recovery="Transaction history could not be loaded. Check the connection and try again."
    >
      <PartyDocumentsTable
        label="Supplier documents"
        storageKey="kawave.suppliers.documents.views.v1"
        rows={activity.rows}
        empty="No transactions yet."
        more={activity.more}
      />
    </QueryGate>
  )
}
