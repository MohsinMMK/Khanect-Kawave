import {
  useState,
  type CSSProperties,
  type DragEvent,
  type ReactNode,
} from "react"
import { HugeiconsIcon } from "@hugeicons/react"
import {
  Alert02Icon,
  ArrowDown01Icon,
  CheckmarkCircle02Icon,
  Clock01Icon,
} from "@hugeicons/core-free-icons"
import type { IconSvgElement } from "@hugeicons/react"
import { toast } from "sonner"

import { LoadMoreRecords } from "@/components/load-more-records"
import { MoneyText } from "@/components/money-text"
import { QueryGate } from "@/components/query-state"
import {
  RecordsTable,
  type RecordsTableColumn,
  type RecordsTableColumnMenu,
} from "@/components/records-table"
import { registerFooter } from "@/components/records-table-notices"
import { Badge } from "@/components/ui/badge"
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible"
import { Empty, EmptyDescription, EmptyHeader } from "@/components/ui/empty"
import { Item } from "@/components/ui/item"
import { RecordPanel } from "@/components/ui/record-panel"
import { SectionTitle } from "@/components/workspace-heading"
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
import { useInvoicePages, type RegisterQuery } from "./invoice-register-query"
import { REGISTER_PAGE_SIZE } from "@/lib/register-state"
import {
  INVOICE_PAYMENT_FILTERS,
  invoiceTableSort,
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

/**
 * The count beside a group: the server total when nothing narrows the list
 * beyond the summary's date scope, otherwise what has loaded.
 */
function GroupCount({
  group,
  summary,
  searched,
  loaded,
  hasMore,
}: {
  group: PaymentGroup
  summary: SalesSummary | undefined
  searched: boolean
  loaded: number
  hasMore: boolean
}) {
  const bucket = searched ? undefined : summary?.[group.value]
  if (bucket)
    return (
      <span className="flex items-center gap-2 text-xs text-muted-foreground tabular-nums">
        <Badge variant="outline">{bucket.count}</Badge>
        <MoneyText value={bucket.amount} />
      </span>
    )
  return (
    <Badge variant="outline">
      {loaded}
      {hasMore ? "+" : ""}
    </Badge>
  )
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
    <RecordPanel
      render={<button type="button" />}
      aria-label={`Show ${row.doc_number}, ${registerCustomerName(row)}`}
      aria-pressed={selected}
      onClick={() => onOpen(row)}
      padding="sm"
      spacing="tight"
      interactive="card"
      className="flex min-h-28 w-full flex-col text-start"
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
    </RecordPanel>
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
  /** The List and Returns page, from 1 (kept in the URL). */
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
      <div
        className="flex min-w-0 snap-x snap-mandatory gap-3 overflow-x-auto overscroll-x-contain pb-3"
        role="region"
        aria-label="Invoice board"
        aria-describedby={canPay ? "invoice-board-hint" : undefined}
      >
        {shownGroups(props.payment).map((group) => (
          <BoardColumn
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
      </div>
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

function BoardColumn({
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
    <RecordPanel
      render={<section />}
      aria-label={`${group.label} invoices`}
      variant="muted"
      padding="column"
      spacing="compact"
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
      className="flex w-[82vw] max-w-96 min-w-64 shrink-0 snap-start flex-col sm:w-72 lg:w-auto lg:flex-1"
    >
      <div className="-mb-1 flex min-h-11 items-center justify-between gap-2">
        <span className="flex items-center gap-2">
          <GroupIcon group={group} />
          <SectionTitle size="sm" level={3}>
            {group.label}
          </SectionTitle>
        </span>
        <GroupCount
          group={group}
          summary={summary}
          searched={Boolean(query.settledSearch)}
          loaded={rows.length}
          hasMore={hasMore}
        />
      </div>
      <QueryGate
        isPending={pages.isPending}
        error={pages.isFetchNextPageError ? null : pages.error}
        onRetry={() => void pages.refetch()}
      >
        {rows.length ? (
          <ul className="flex flex-col gap-2">
            {rows.map((row) => {
              const draggable = canDrag && boardPayable(row)
              return (
                <li
                  key={row.id}
                  draggable={draggable || undefined}
                  data-dragging={drag?.row.id === row.id || undefined}
                  className={cn(
                    draggable && "cursor-grab active:cursor-grabbing",
                    "data-dragging:opacity-50"
                  )}
                  onDragStart={(event) => {
                    event.dataTransfer.effectAllowed = "move"
                    event.dataTransfer.setData("text/plain", row.doc_number)
                    onDragStart(row)
                  }}
                  onDragEnd={onDragEnd}
                >
                  <InvoiceCard
                    row={row}
                    onOpen={onOpen}
                    selected={selectedId === row.id}
                  />
                </li>
              )
            })}
          </ul>
        ) : (
          <RecordPanel render={<p />} padding="sm" tone="subdued">
            {group.empty}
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

/** Cards: the filtered list as a grid of cards. */
export function InvoiceCardsView({
  query,
  payment,
  selectedId,
  onOpen,
  empty,
}: RegisterViewProps & { empty: ReactNode }) {
  const { pages, rows, hasMore } = useInvoicePages({
    ...query,
    payment,
    limit: REGISTER_PAGE_SIZE,
  })
  return (
    <QueryGate
      isPending={pages.isPending}
      error={pages.isFetchNextPageError ? null : pages.error}
      onRetry={() => void pages.refetch()}
    >
      {rows.length ? (
        <ul
          aria-label="Invoice cards"
          className="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4"
        >
          {rows.map((row) => (
            <li key={row.id} className="flex">
              <InvoiceCard
                row={row}
                onOpen={onOpen}
                selected={selectedId === row.id}
              />
            </li>
          ))}
        </ul>
      ) : (
        empty
      )}
      <LoadMoreRecords
        hasMore={hasMore}
        pending={pages.isFetchingNextPage}
        onLoad={() => void pages.fetchNextPage()}
        label="Load more invoices"
        pendingLabel="Loading invoices…"
      />
    </QueryGate>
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
  return (
    <RecordPanel aria-label="Invoices by payment status" className="min-w-0">
      {shownGroups(props.payment).map((group) => (
        <GroupedSection
          key={group.value}
          group={group}
          columns={columns}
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
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const { pages, rows, hasMore } = useInvoicePages({
    ...query,
    payment: [group.value],
    limit: 25,
  })
  return (
    <Collapsible open={open} onOpenChange={onOpenChange} variant="register-row">
      <CollapsibleTrigger
        variant="register-row"
        aria-label={`${open ? "Collapse" : "Expand"} ${group.label}`}
      >
        <HugeiconsIcon
          icon={ArrowDown01Icon}
          aria-hidden="true"
          className={cn(
            "size-4 shrink-0 transition-transform duration-(--duration-quick) motion-reduce:transition-none",
            !open && "-rotate-90 rtl:rotate-90"
          )}
        />
        <GroupIcon group={group} />
        <span className="text-sm font-medium">{group.label}</span>
        <span className="ms-auto">
          <GroupCount
            group={group}
            summary={summary}
            searched={Boolean(query.settledSearch)}
            loaded={rows.length}
            hasMore={hasMore}
          />
        </span>
      </CollapsibleTrigger>
      <CollapsibleContent>
        <div className="flex min-w-0 flex-col gap-3">
          <QueryGate
            isPending={pages.isPending}
            error={pages.isFetchNextPageError ? null : pages.error}
            onRetry={() => void pages.refetch()}
          >
            {rows.length ? (
              <RecordsTable
                fit={false}
                density="register"
                rows={rows}
                columns={columns}
                caption={`${group.label} invoices`}
                onRowClick={onOpen}
                selectedRowId={selectedId}
                sort={invoiceTableSort(query.sort)}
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
                footer={registerFooter(
                  rows.length,
                  { one: "invoice", many: "invoices" },
                  hasMore
                )}
              />
            ) : (
              <Empty variant="compact">
                <EmptyHeader>
                  <EmptyDescription>{group.empty}</EmptyDescription>
                </EmptyHeader>
              </Empty>
            )}
            <LoadMoreRecords
              hasMore={hasMore}
              pending={pages.isFetchingNextPage}
              onLoad={() => void pages.fetchNextPage()}
              label={`Load more ${group.label.toLocaleLowerCase()}`}
              pendingLabel="Loading…"
            />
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
    <RecordPanel
      render={<section />}
      aria-label={title}
      padding="default"
      spacing="compact"
      className="flex flex-col"
    >
      <SectionTitle size="sm">{title}</SectionTitle>
      <QueryGate
        isPending={pages.isPending}
        error={pages.error}
        onRetry={() => void pages.refetch()}
      >
        {rows.length ? (
          <ul className="flex flex-col divide-y divide-border">
            {rows.slice(0, 5).map((row) => (
              <li key={row.id}>
                <Item
                  render={<button type="button" />}
                  variant="list-row"
                  size="row-flush"
                  interactive="text"
                  className="justify-between"
                  aria-pressed={selectedId === row.id}
                  onClick={() => onOpen(row)}
                >
                  <span className="flex min-w-0 flex-col gap-1">
                    <span className="flex min-w-0 items-center gap-2">
                      <bdi className="font-medium">{row.doc_number}</bdi>
                      <PaymentStatusDot state={row.payment_state} />
                    </span>
                    <bdi
                      dir="auto"
                      className="truncate text-xs text-muted-foreground"
                    >
                      {registerCustomerName(row)}
                      {row.due_on && row.payment_state !== "paid"
                        ? ` · Due ${formatBusinessDate(row.due_on)}`
                        : ""}
                    </bdi>
                  </span>
                  <span className="shrink-0 tabular-nums">
                    <MoneyText
                      value={
                        row.payment_state === "paid"
                          ? row.total
                          : (row.outstanding_amount ?? row.total)
                      }
                    />
                  </span>
                </Item>
              </li>
            ))}
          </ul>
        ) : (
          <Empty variant="compact" kind="nothing-yet">
            <EmptyHeader>
              <EmptyDescription>{empty}</EmptyDescription>
            </EmptyHeader>
          </Empty>
        )}
      </QueryGate>
    </RecordPanel>
  )
}

/**
 * Overview split: how many invoices are open, overdue and paid, from the
 * server summary. Counts, not amounts: open and overdue amounts are what is
 * still owed while paid is invoice totals, so their amounts do not add up.
 */
export function PaymentSplit({ summary }: { summary: SalesSummary }) {
  const total = INVOICE_PAYMENT_FILTERS.reduce(
    (sum, state) => sum + summary[state].count,
    0
  )
  if (total === 0) return null
  return (
    <RecordPanel
      render={<section />}
      aria-label="Invoices by payment status"
      padding="default"
      spacing="compact"
      className="flex flex-col"
    >
      <div className="flex items-baseline justify-between gap-3">
        <SectionTitle size="sm">Payment status</SectionTitle>
        <span className="text-xs text-muted-foreground tabular-nums">
          {total} {total === 1 ? "invoice" : "invoices"}
        </span>
      </div>
      <div aria-hidden="true" className="flex h-2 w-full gap-1 overflow-hidden">
        {INVOICE_PAYMENT_FILTERS.map((state) =>
          summary[state].count ? (
            <span
              key={state}
              className={cn("h-full grow-(--split-share)", SPLIT_FILL[state])}
              style={{ "--split-share": summary[state].count } as CSSProperties}
            />
          ) : null
        )}
      </div>
      <ul className="grid grid-cols-3 gap-2 text-sm">
        {INVOICE_PAYMENT_FILTERS.map((state) => (
          <li key={state} className="flex min-w-0 items-center gap-2">
            <GroupIcon group={PAYMENT_GROUPS[state]} />
            <span className="truncate">{PAYMENT_GROUPS[state].label}</span>
            <span className="ms-auto text-muted-foreground tabular-nums">
              {Math.round((summary[state].count / total) * 100)}%
            </span>
          </li>
        ))}
      </ul>
    </RecordPanel>
  )
}

const SPLIT_FILL: Record<InvoicePaymentFilter, string> = {
  open: "bg-muted-foreground/60",
  overdue: "bg-warning",
  paid: "bg-success",
}
