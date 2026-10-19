import { HugeiconsIcon, type IconSvgElement } from "@hugeicons/react"
import {
  Alert02Icon,
  CheckmarkCircle02Icon,
  Clock01Icon,
} from "@hugeicons/core-free-icons"

import { formatBusinessDate } from "@/features/invoices/invoice-register"
import { LoadMoreRecords } from "@/components/load-more-records"
import { MoneyText } from "@/components/money-text"
import { QueryGate } from "@/components/query-state"
import { Badge } from "@/components/ui/badge"
import { RecordPanel } from "@/components/ui/record-panel"
import { SectionTitle } from "@/components/workspace-heading"
import { formatPhone } from "@/lib/phone-number"
import type { CustomerBalance, CustomerRegisterRow } from "@/lib/types"
import { cn } from "@/lib/utils"
import {
  CUSTOMER_BOARD_PAGE_SIZE,
  useCustomerRegisterPages,
  type CustomerRegisterQuery,
} from "./customer-register-query"
import { CUSTOMER_BALANCES } from "./customer-register-search"
import { customerBalanceLabel } from "./customer-register-views"
import { PartyAvatar } from "./party-avatar"

type BalanceColumn = {
  value: CustomerBalance
  icon: IconSvgElement
  iconClassName: string
  empty: string
}

const COLUMNS: Record<CustomerBalance, BalanceColumn> = {
  overdue: {
    value: "overdue",
    icon: Alert02Icon,
    // Overdue is recoverable: attention, not failure (DESIGN colors).
    iconClassName: "text-warning-foreground",
    empty: "No customer has an overdue balance.",
  },
  owing: {
    value: "owing",
    icon: Clock01Icon,
    iconClassName: "text-muted-foreground",
    empty: "No customer owes anything not yet due.",
  },
  settled: {
    value: "settled",
    icon: CheckmarkCircle02Icon,
    iconClassName: "text-success",
    empty: "No settled customers.",
  },
}

export type CustomerBoardProps = {
  query: Omit<CustomerRegisterQuery, "balance" | "limit">
  /** Balances chosen in Filter; empty shows every column. */
  balance: readonly CustomerBalance[]
  selectedId: string | undefined
  onOpen: (row: CustomerRegisterRow) => void
}

/**
 * Board: one column per balance (Overdue, Owes, Settled), each loading its
 * own server pages in the register order. Columns follow the Filter's
 * balance choice. Balances move on their own as invoices and payments post,
 * so cards do not drag.
 */
export function CustomerBoard({ balance, ...props }: CustomerBoardProps) {
  const shown = balance.length
    ? CUSTOMER_BALANCES.filter((state) => balance.includes(state))
    : CUSTOMER_BALANCES
  return (
    <div
      className="flex min-w-0 snap-x snap-mandatory gap-3 overflow-x-auto overscroll-x-contain pb-3"
      role="region"
      aria-label="Customer board"
    >
      {shown.map((state) => (
        <BoardColumn key={state} column={COLUMNS[state]} {...props} />
      ))}
    </div>
  )
}

function BoardColumn({
  column,
  query,
  selectedId,
  onOpen,
}: Omit<CustomerBoardProps, "balance"> & { column: BalanceColumn }) {
  const { pages, rows, total, hasMore } = useCustomerRegisterPages({
    ...query,
    balance: [column.value],
    limit: CUSTOMER_BOARD_PAGE_SIZE,
  })
  const label = customerBalanceLabel(column.value)
  // Search or filters can empty a column; Clear filters sits in the header.
  const filtered = Boolean(query.settledSearch || query.type || query.group)
  return (
    <RecordPanel
      render={<section />}
      aria-label={`${label} customers`}
      variant="muted"
      padding="column"
      spacing="compact"
      className="flex w-[82vw] max-w-96 min-w-64 shrink-0 snap-start flex-col sm:w-72 lg:w-auto lg:flex-1"
    >
      <div className="-mb-1 flex min-h-11 items-center justify-between gap-2">
        <span className="flex items-center gap-2">
          <HugeiconsIcon
            icon={column.icon}
            aria-hidden="true"
            className={cn("size-4 shrink-0", column.iconClassName)}
          />
          <SectionTitle size="sm" level={3}>
            {label}
          </SectionTitle>
        </span>
        <Badge variant="outline">{total ?? rows.length}</Badge>
      </div>
      <QueryGate
        isPending={pages.isPending}
        error={pages.isFetchNextPageError ? null : pages.error}
        onRetry={() => void pages.refetch()}
      >
        {rows.length ? (
          <ul className="flex flex-col gap-2">
            {rows.map((row) => (
              <li key={row.id}>
                <CustomerCard
                  row={row}
                  onOpen={onOpen}
                  selected={selectedId === row.id}
                />
              </li>
            ))}
          </ul>
        ) : (
          <RecordPanel render={<p />} padding="sm" tone="subdued">
            {filtered ? "No matching customers." : column.empty}
          </RecordPanel>
        )}
        <LoadMoreRecords
          hasMore={hasMore}
          pending={pages.isFetchingNextPage}
          onLoad={() => void pages.fetchNextPage()}
          label="Load more"
          pendingLabel="Loading…"
        />
      </QueryGate>
    </RecordPanel>
  )
}

/** One customer as a board card: name, contact, what is owed and when last seen. */
function CustomerCard({
  row,
  onOpen,
  selected,
}: {
  row: CustomerRegisterRow
  onOpen: (row: CustomerRegisterRow) => void
  selected: boolean
}) {
  const contact =
    (row.phone ? formatPhone(row.phone) : "") || row.email || row.contact_name
  // The card's visible text is its accessible name, so screen readers hear
  // the contact, what is owed and the last activity, not just the name.
  // The card opens the side sheet; the open customer is marked current.
  return (
    <RecordPanel
      render={<button type="button" />}
      aria-current={selected ? "true" : undefined}
      onClick={() => onOpen(row)}
      padding="sm"
      spacing="tight"
      interactive="card"
      className="flex min-h-28 w-full flex-col text-start"
    >
      <span className="flex max-w-full min-w-0 items-center gap-2">
        <PartyAvatar party={row} size="sm" />
        <bdi
          dir="auto"
          className="min-w-0 truncate font-medium"
          title={row.display_name}
        >
          {row.display_name}
        </bdi>
      </span>
      {contact ? (
        <bdi dir="auto" className="max-w-full truncate text-foreground/75">
          {contact}
        </bdi>
      ) : null}
      <span className="mt-auto flex w-full items-end justify-between gap-2">
        <span className="font-medium tabular-nums">
          <span className="sr-only">Still owed </span>
          <MoneyText value={row.owed} />
        </span>
        <span className="text-xs whitespace-nowrap text-foreground/70">
          {row.last_activity_on
            ? `Last ${formatBusinessDate(row.last_activity_on)}`
            : "No activity yet"}
        </span>
      </span>
    </RecordPanel>
  )
}
