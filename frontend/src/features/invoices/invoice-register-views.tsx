import { useState, type DragEvent, type ReactNode } from "react"
import { HugeiconsIcon } from "@hugeicons/react"
import {
  Alert02Icon,
  CheckmarkCircle02Icon,
  Clock01Icon,
} from "@hugeicons/core-free-icons"
import type { IconSvgElement } from "@hugeicons/react"
import { toast } from "@/lib/toast"

import { Board, BoardCard, BoardColumn } from "@/components/board-column"
import { CompactEmpty } from "@/components/compact-empty"
import { MoneyText } from "@/components/money-text"
import { QueryGate } from "@/components/query-state"
import {
  RecordsTable,
  type RecordsTableColumn,
  type RecordsTableColumnMenu,
} from "@/components/records-table"
import {
  RegisterCards,
  RegisterCount,
  RegisterShortList,
  RegisterSplitBar,
} from "@/components/register-summary-parts"
import { SettlingRows } from "@/components/settling-rows"
import { TablePager } from "@/components/table-pager"
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleIndicator,
  CollapsibleTrigger,
} from "@/components/ui/collapsible"
import { RecordPanel } from "@/components/ui/record-panel"
import { useAuth } from "@/lib/auth"
import { moneyPositive } from "@/lib/money"
import { can } from "@/lib/permissions"
import type {
  DocumentSummary,
  RegisterSort,
  RegisterSortKey,
  SalesSummary,
} from "@/lib/types"
import { cn } from "@/lib/utils"
import { PaymentStatusDot } from "@/features/sales-documents/document-status-dots"
import { payableFromRow, type PayableInvoice } from "./invoice-payment"
import { InvoicePaymentSheet } from "./invoice-payment-sheet"
import { registerCustomerName } from "./invoice-register"
import { formatBusinessDate } from "@/lib/qatar"
import {
  useInvoicePage,
  useInvoicePages,
  type RegisterQuery,
} from "./invoice-register-query"
import {
  splitSort,
  useTablePageSize,
  type TablePageSize,
} from "@/lib/register-state"
import {
  INVOICE_PAYMENT_FILTERS,
  nextInvoiceSort,
  type InvoicePaymentFilter,
} from "./invoice-search"

type PaymentGroup = {
  value: InvoicePaymentFilter
  label: string
  icon: IconSvgElement
  iconClassName: string
  empty: string
}

const PAYMENT_GROUPS: Record<InvoicePaymentFilter, PaymentGroup> = {
  open: {
    value: "open",
    label: "Open",
    icon: Clock01Icon,
    iconClassName: "text-muted-foreground",
    empty: "No open invoices.",
  },
  overdue: {
    value: "overdue",
    label: "Overdue",
    icon: Alert02Icon,
    // Overdue is recoverable: attention, not failure (DESIGN colors).
    iconClassName: "text-warning-foreground",
    empty: "Nothing overdue.",
  },
  paid: {
    value: "paid",
    label: "Paid",
    icon: CheckmarkCircle02Icon,
    iconClassName: "text-success",
    empty: "No paid invoices.",
  },
}

/** The payment groups a view shows: the chosen ones, or all three. */
function shownGroups(payment: readonly InvoicePaymentFilter[]) {
  return INVOICE_PAYMENT_FILTERS.filter(
    (state) => payment.length === 0 || payment.includes(state)
  ).map((state) => PAYMENT_GROUPS[state])
}

function GroupIcon({ group }: { group: PaymentGroup }) {
  return (
    <HugeiconsIcon
      icon={group.icon}
      aria-hidden="true"
      className={cn("size-4 shrink-0", group.iconClassName)}
    />
  )
}

/** One invoice as a card: board columns and the Cards view. */
function InvoiceCard({
  row,
  onOpen,
  selected,
}: {
  row: DocumentSummary
  onOpen: (row: DocumentSummary) => void
  selected: boolean
}) {
  const owed =
    row.outstanding_amount !== null &&
    !row.reversed &&
    row.payment_state !== "paid"
  return (
    <BoardCard
      aria-label={`Show ${row.doc_number}, ${registerCustomerName(row)}`}
      aria-pressed={selected}
      onClick={() => onOpen(row)}
    >
      <span className="flex w-full items-start justify-between gap-2">
        <bdi className="font-medium break-all">{row.doc_number}</bdi>
        <PaymentStatusDot state={row.payment_state} />
      </span>
      <bdi dir="auto" className="max-w-full truncate text-foreground/75">
        {registerCustomerName(row)}
      </bdi>
      <span className="mt-auto flex w-full items-end justify-between gap-2">
        <span className="font-medium tabular-nums">
          <MoneyText value={row.total} />
        </span>
        {row.due_on && owed ? (
          <span className="text-xs whitespace-nowrap text-foreground/70">
            Due {formatBusinessDate(row.due_on)}
          </span>
        ) : (
          <span className="text-xs whitespace-nowrap text-foreground/70">
            {formatBusinessDate(row.transaction_date ?? null)}
          </span>
        )}
      </span>
    </BoardCard>
  )
}

export type RegisterViewProps = {
  query: Omit<RegisterQuery, "payment" | "limit">
  payment: readonly InvoicePaymentFilter[]
  summary: SalesSummary | undefined
  selectedId: string | undefined
  onOpen: (row: DocumentSummary) => void
  /** A table heading chose this order (List, Grouped and Returns tables). */
  onSortChange?: (sort: RegisterSort) => void
  /** Heading menus (sort, move, hide) for the List, Grouped and Returns tables. */
  columnMenu?: RecordsTableColumnMenu
  /** The List, Cards and Returns page, from 1 (kept in the URL). */
  page: number
  onPageChange: (page: number) => void
}

type BoardDrag = { row: DocumentSummary; from: InvoicePaymentFilter }

/** True when a card can be dragged to Paid: something is owed to a customer. */
function boardPayable(row: DocumentSummary): boolean {
  return (
    Boolean(row.party_id) &&
    !row.reversed &&
    row.payment_state !== "paid" &&
    row.outstanding_amount !== null &&
    moneyPositive(row.outstanding_amount)
  )
}

/**
 * Why a dragged card cannot land on a column, or null when it can. Only Paid
 * accepts a card: overdue follows the due date. Paid cards do not drag, so a
 * payment is never undone by moving a card back.
 */
function boardDropRefusal(
  drag: BoardDrag,
  to: InvoicePaymentFilter
): string | null {
  if (drag.from === to || to === "paid") return null
  if (to === "overdue")
    return "Invoices move to Overdue on their own once the due date passes."
  return "An overdue invoice stays overdue until it is paid."
}

/**
 * Board: one column per payment state, each loading its own pages. Staff who
 * can take customer payments drag an owed card to Paid to open Take payment; the other columns refuse with the reason.
 */
export function InvoiceBoardView(props: RegisterViewProps) {
  const { user } = useAuth()
  const canPay = can(user, "customer_payment_record")
  const [drag, setDrag] = useState<BoardDrag | null>(null)
  const [paying, setPaying] = useState<PayableInvoice | null>(null)

  function drop(to: InvoicePaymentFilter) {
    const current = drag
    setDrag(null)
    if (!current || current.from === to) return
    const refusal = boardDropRefusal(current, to)
    if (refusal) {
      toast.error(refusal)
      return
    }
    const payable = payableFromRow(current.row)
    if (!payable) {
      toast.error("Nothing is owed by a customer on this invoice.")
      return
    }
    setPaying(payable)
  }

  return (
    <>
      <Board
        aria-label="Invoice board"
        aria-describedby={canPay ? "invoice-board-hint" : undefined}
      >
        {shownGroups(props.payment).map((group) => (
          <PaymentBoardColumn
            key={group.value}
            group={group}
            {...props}
            canDrag={canPay}
            drag={drag}
            onDragStart={(row) => setDrag({ row, from: group.value })}
            onDragEnd={() => setDrag(null)}
            onDrop={() => drop(group.value)}
          />
        ))}
      </Board>
      {canPay ? (
        <p id="invoice-board-hint" className="sr-only">
          Drag an invoice to Paid to record its payment, or open it and choose
          Take payment.
        </p>
      ) : null}
      <InvoicePaymentSheet
        invoice={paying}
        onOpenChange={(open) => {
          if (!open) setPaying(null)
        }}
      />
    </>
  )
}

function PaymentBoardColumn({
  group,
  query,
  summary,
  selectedId,
  onOpen,
  canDrag,
  drag,
  onDragStart,
  onDragEnd,
  onDrop,
}: RegisterViewProps & {
  group: PaymentGroup
  canDrag: boolean
  drag: BoardDrag | null
  onDragStart: (row: DocumentSummary) => void
  onDragEnd: () => void
  onDrop: () => void
}) {
  const { pages, rows, hasMore } = useInvoicePages({
    ...query,
    payment: [group.value],
    limit: 20,
  })
  const [over, setOver] = useState(false)
  const target = drag && drag.from !== group.value
  const dropState = target
    ? boardDropRefusal(drag, group.value)
      ? "refused"
      : "allowed"
    : undefined
  const acceptDrag = (event: DragEvent) => {
    if (!target) return
    // Refused columns still take the drop so they can say why.
    event.preventDefault()
    event.dataTransfer.dropEffect = dropState === "allowed" ? "move" : "none"
    if (!over) setOver(true)
  }
  return (
    <BoardColumn
      aria-label={`${group.label} invoices`}
      title={group.label}
      icon={<GroupIcon group={group} />}
      count={
        <RegisterCount
          total={query.settledSearch ? undefined : summary?.[group.value]}
          loaded={rows.length}
          hasMore={hasMore}
        />
      }
      pages={pages}
      rows={rows}
      hasMore={hasMore}
      empty={group.empty}
      renderCard={(row) => (
        <InvoiceCard
          row={row}
          onOpen={onOpen}
          selected={selectedId === row.id}
        />
      )}
      itemProps={(row) => {
        const draggable = canDrag && boardPayable(row)
        return {
          draggable: draggable || undefined,
          "data-dragging": drag?.row.id === row.id || undefined,
          className: cn(
            draggable && "cursor-grab active:cursor-grabbing",
            "data-dragging:opacity-50"
          ),
          onDragStart: (event) => {
            event.dataTransfer.effectAllowed = "move"
            event.dataTransfer.setData("text/plain", row.doc_number)
            onDragStart(row)
          },
          onDragEnd,
        }
      }}
      data-drop={dropState}
      data-over={(over && target) || undefined}
      onDragEnter={acceptDrag}
      onDragOver={acceptDrag}
      onDragLeave={(event: DragEvent) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null))
          setOver(false)
      }}
      onDrop={(event: DragEvent) => {
        event.preventDefault()
        setOver(false)
        onDrop()
      }}
      interactive="dropTarget"
    />
  )
}

/** Cards: the filtered list as a grid of cards. */
export function InvoiceCardsView({
  query,
  payment,
  selectedId,
  onOpen,
  empty,
  page,
  onPageChange,
}: RegisterViewProps & { empty: ReactNode }) {
  const size = useTablePageSize("kawave.invoices.cards.page-size", 25)
  const register = useInvoicePage(
    { ...query, payment },
    { page, onPageChange, size }
  )
  return (
    <RegisterCards
      label="Invoice cards"
      register={register}
      empty={empty}
      renderCard={(row) => (
        <InvoiceCard
          row={row}
          onOpen={onOpen}
          selected={selectedId === row.id}
        />
      )}
      recovery="Invoices could not be loaded. Check the connection and try again."
    />
  )
}

/** Grouped: the List table split into collapsible payment sections. */
export function InvoiceGroupedView({
  columns,
  ...props
}: RegisterViewProps & {
  columns: RecordsTableColumn<DocumentSummary>[]
}) {
  const [closed, setClosed] = useState<InvoicePaymentFilter[]>([])
  const size = useTablePageSize("kawave.invoices.grouped.page-size", 25)
  return (
    <RecordPanel aria-label="Invoices by payment status" className="min-w-0">
      {shownGroups(props.payment).map((group) => (
        <GroupedSection
          key={group.value}
          group={group}
          columns={columns}
          size={size}
          open={!closed.includes(group.value)}
          onOpenChange={(open) =>
            setClosed((current) =>
              open
                ? current.filter((item) => item !== group.value)
                : [...current, group.value]
            )
          }
          {...props}
        />
      ))}
    </RecordPanel>
  )
}

function GroupedSection({
  group,
  columns,
  size,
  open,
  onOpenChange,
  query,
  summary,
  selectedId,
  onOpen,
  onSortChange,
  columnMenu,
}: RegisterViewProps & {
  group: PaymentGroup
  columns: RecordsTableColumn<DocumentSummary>[]
  size: TablePageSize
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  // Each group keeps its own page; the URL's page belongs to the List.
  const [page, setPage] = useState(1)
  const register = useInvoicePage(
    { ...query, payment: [group.value] },
    { page, onPageChange: setPage, size, label: `${group.label} pages` }
  )
  const { rows } = register
  return (
    <Collapsible open={open} onOpenChange={onOpenChange} variant="register-row">
      <CollapsibleTrigger
        variant="register-row"
        aria-label={`${open ? "Collapse" : "Expand"} ${group.label}`}
      >
        <CollapsibleIndicator />
        <GroupIcon group={group} />
        <span className="text-sm font-medium">{group.label}</span>
        <span className="ms-auto">
          <RegisterCount
            total={query.settledSearch ? undefined : summary?.[group.value]}
            loaded={(register.pager.offset ?? 0) + rows.length}
            hasMore={Boolean(register.pager.hasNext)}
          />
        </span>
      </CollapsibleTrigger>
      <CollapsibleContent>
        <div className="flex min-w-0 flex-col gap-3">
          <QueryGate
            isPending={register.query.isPending}
            error={register.error}
            onRetry={() => void register.query.refetch()}
          >
            {rows.length ? (
              <SettlingRows settling={register.settling}>
                <RecordsTable
                  fit={false}
                  density="register"
                  rows={rows}
                  columns={columns}
                  caption={`${group.label} invoices`}
                  onRowClick={onOpen}
                  selectedRowId={selectedId}
                  sort={splitSort(query.sort)}
                  onSortChange={
                    onSortChange
                      ? (key) =>
                          onSortChange(
                            nextInvoiceSort(query.sort, key as RegisterSortKey)
                          )
                      : undefined
                  }
                  columnMenu={columnMenu}
                  columnFit
                  pinFirstColumn
                />
                <TablePager {...register.pager} />
              </SettlingRows>
            ) : (
              <CompactEmpty>{group.empty}</CompactEmpty>
            )}
          </QueryGate>
        </div>
      </CollapsibleContent>
    </Collapsible>
  )
}

/**
 * Overview "Due next": the five unpaid invoices with the nearest due date,
 * overdue ones first, and "Latest": the five newest invoices.
 */
export function InvoiceShortList({
  title,
  query,
  payment,
  sort,
  empty,
  selectedId,
  onOpen,
}: {
  title: string
  query: Omit<RegisterQuery, "payment" | "limit" | "sort">
  payment: readonly InvoicePaymentFilter[]
  sort: RegisterSort
  empty: string
  selectedId: string | undefined
  onOpen: (row: DocumentSummary) => void
}) {
  const { pages, rows } = useInvoicePages({
    ...query,
    payment,
    sort,
    limit: 5,
  })
  return (
    <RegisterShortList
      title={title}
      pages={pages}
      rows={rows}
      empty={empty}
      selectedId={selectedId}
      onOpen={onOpen}
      describe={(row) => ({
        number: row.doc_number,
        status: <PaymentStatusDot state={row.payment_state} />,
        detail: `${registerCustomerName(row)}${
          row.due_on && row.payment_state !== "paid"
            ? ` · Due ${formatBusinessDate(row.due_on)}`
            : ""
        }`,
        amount:
          row.payment_state === "paid"
            ? row.total
            : (row.outstanding_amount ?? row.total),
      })}
    />
  )
}

/**
 * Overview split: how many invoices are open, overdue and paid, from the
 * server summary. Counts, not amounts: open and overdue amounts are what is
 * still owed while paid is invoice totals, so their amounts do not add up.
 */
export function PaymentSplit({ summary }: { summary: SalesSummary }) {
  return (
    <RegisterSplitBar
      label="Invoices by payment status"
      title="Payment status"
      unit={{ one: "invoice", many: "invoices" }}
      columns={3}
      parts={INVOICE_PAYMENT_FILTERS.map((state) => ({
        key: state,
        label: PAYMENT_GROUPS[state].label,
        count: summary[state].count,
        fill: SPLIT_FILL[state],
        mark: <GroupIcon group={PAYMENT_GROUPS[state]} />,
      }))}
    />
  )
}

const SPLIT_FILL: Record<InvoicePaymentFilter, string> = {
  open: "bg-muted-foreground/60",
  overdue: "bg-warning",
  paid: "bg-success",
}
