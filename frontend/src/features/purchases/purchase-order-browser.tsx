import { RecordPanel } from "@/components/ui/record-panel"
import { SearchField } from "@/components/search-field"
import { useMemo, useState, useSyncExternalStore } from "react"
import { useQuery } from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"
import {
  ArrowRight01Icon,
  Cancel01Icon,
  ShoppingBag01Icon,
} from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"

import { AppSelect } from "@/components/app-select"
import { MoneyText } from "@/components/money-text"
import { QueryGate } from "@/components/query-state"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import {
  Drawer,
  DrawerContent,
  DrawerClose,
  DrawerDescription,
  DrawerHeader,
  DrawerTitle,
} from "@/components/ui/drawer"
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty"
import { fetchPurchaseOrder } from "@/lib/api"
import { keys } from "@/lib/query-keys"
import { formatQatar } from "@/lib/qatar"
import type { PurchaseOrder, PurchaseOrderSummary } from "@/lib/types"

type StatusFilter =
  | "all"
  | "draft"
  | "confirmed"
  | "partial"
  | "received"
  | "cancelled"

const COMPACT_BREAKPOINT = 1280
function subscribeCompact(onChange: () => void): () => void {
  const query = window.matchMedia(`(max-width: ${COMPACT_BREAKPOINT - 1}px)`)
  query.addEventListener("change", onChange)
  return () => query.removeEventListener("change", onChange)
}
function useCompactOrderBrowser(): boolean {
  return useSyncExternalStore(
    subscribeCompact,
    () => window.innerWidth < COMPACT_BREAKPOINT,
    () => false
  )
}

function statusLabel(status: PurchaseOrderSummary["status"]): string {
  return status === "draft"
    ? "Draft"
    : status === "confirmed"
      ? "Confirmed"
      : "Cancelled"
}

function receiptLabel(status: PurchaseOrderSummary["receipt_status"]): string {
  return status === "not_received"
    ? "Not received"
    : status === "partially_received"
      ? "Partially received"
      : "Fully received"
}

function matchesStatus(
  order: PurchaseOrderSummary,
  status: StatusFilter
): boolean {
  if (status === "all") return true
  if (status === "partial") return order.receipt_status === "partially_received"
  if (status === "received") return order.receipt_status === "fully_received"
  return order.status === status
}

function quantity(value: string): string {
  const [whole, fraction = ""] = value.split(".")
  const groupedWhole = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ",")
  const visibleFraction = fraction.replace(/0+$/, "")
  return visibleFraction ? `${groupedWhole}.${visibleFraction}` : groupedWhole
}

function OrderPreview({
  order,
  onOpen,
  onReceive,
  inDrawer = false,
}: {
  order: PurchaseOrder
  onOpen: (order: PurchaseOrder) => void
  /** Absent when the person may not record purchases. */
  onReceive?: (order: PurchaseOrder) => void
  inDrawer?: boolean
}) {
  const [mobileTab, setMobileTab] = useState<"summary" | "history">("summary")
  const [mobileLinesOpen, setMobileLinesOpen] = useState(false)
  const canReceive =
    order.status === "confirmed" && order.receipt_status !== "fully_received"
  const events = [
    {
      key: "created",
      label: "Draft created",
      at: order.created_at,
      description: "Supplier order prepared.",
    },
    ...(order.confirmed_at
      ? [
          {
            key: "confirmed",
            label: "Order confirmed",
            at: order.confirmed_at,
            description: "Order saved. Stock has not changed.",
          },
        ]
      : []),
    ...order.receipts.map((receipt) => ({
      key: receipt.id,
      label: `Purchase ${receipt.document_number} saved`,
      at: receipt.posted_at,
      description: "Stock and supplier balance updated.",
      documentId: receipt.document_id,
    })),
    ...(order.cancelled_at
      ? [
          {
            key: "cancelled",
            label: "Order cancelled",
            at: order.cancelled_at,
            description: "No further receiving is available.",
          },
        ]
      : []),
  ].sort((first, second) => first.at.localeCompare(second.at))

  const orderLines = (
    <section aria-label="Order lines">
      {inDrawer ? (
        <button
          type="button"
          className="flex w-full items-center justify-between py-2 text-start text-sm font-medium focus-visible:outline-2 focus-visible:outline-primary xl:hidden"
          aria-expanded={mobileLinesOpen}
          aria-controls={`drawer-order-lines-${order.id}`}
          onClick={() => setMobileLinesOpen((open) => !open)}
        >
          <span>Order lines ({order.lines.length})</span>
          <HugeiconsIcon
            icon={ArrowRight01Icon}
            className={`size-4 transition-transform ${mobileLinesOpen ? "rotate-90" : ""}`}
            aria-hidden="true"
          />
        </button>
      ) : (
        <h3 className="mb-3 text-sm font-medium">Order lines</h3>
      )}
      <RecordPanel
        divided
        id={inDrawer ? `drawer-order-lines-${order.id}` : undefined}
        className={inDrawer && !mobileLinesOpen ? "hidden" : undefined}
      >
        {order.lines.map((line) => (
          <div key={line.id} className="flex flex-col gap-2 px-3 py-3 text-sm">
            <div className="min-w-0 font-medium">
              {line.variant_name || line.product_name}
            </div>
            <div className="grid grid-cols-3 gap-2 text-xs">
              <span>
                Ordered{" "}
                <strong className="block text-sm text-foreground tabular-nums">
                  {quantity(line.quantity)} {line.base_unit_symbol ?? ""}
                </strong>
              </span>
              <span>
                Received{" "}
                <strong className="block text-sm text-foreground tabular-nums">
                  {quantity(line.received_quantity)}{" "}
                  {line.base_unit_symbol ?? ""}
                </strong>
              </span>
              <span>
                Remaining{" "}
                <strong className="block text-sm text-foreground tabular-nums">
                  {quantity(line.remaining_quantity)}{" "}
                  {line.base_unit_symbol ?? ""}
                </strong>
              </span>
            </div>
          </div>
        ))}
      </RecordPanel>
    </section>
  )
  const orderHistory = (
    <section aria-label="Order history">
      <h3 className="mb-3 text-sm font-medium">History</h3>
      <ol className="flex flex-col gap-4 border-s ps-4">
        {events.map((event) => (
          <li
            key={event.key}
            className="relative text-sm before:absolute before:-start-[21px] before:top-1 before:size-2 before:rounded-full before:bg-primary"
          >
            <p className="text-xs text-muted-foreground">
              {formatQatar(event.at)}
            </p>
            <p className="font-medium">{event.label}</p>
            <p className="text-xs text-muted-foreground">{event.description}</p>
            {"documentId" in event && event.documentId ? (
              <Link
                to="/documents/$documentId"
                params={{ documentId: event.documentId }}
                className="mt-1 inline-block text-xs font-medium text-primary underline underline-offset-4"
              >
                View purchase
              </Link>
            ) : null}
          </li>
        ))}
      </ol>
    </section>
  )

  return (
    <div className="flex min-h-0 flex-col gap-6 p-4 md:p-6">
      <div className="flex items-start justify-between gap-3">
        <div className={`min-w-0 ${inDrawer ? "pe-8" : ""}`}>
          <p className="truncate text-lg font-medium">{order.supplier_name}</p>
          <p className="mt-0.5 text-sm text-muted-foreground">
            {order.order_number}
            {order.supplier_reference
              ? ` · Ref ${order.supplier_reference}`
              : ""}
          </p>
        </div>
        {!inDrawer ? (
          <Button variant="ghost" size="sm" onClick={() => onOpen(order)}>
            Open order
          </Button>
        ) : null}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <Badge variant="secondary">{statusLabel(order.status)}</Badge>
        <span className="text-xs text-muted-foreground">
          {receiptLabel(order.receipt_status)}
        </span>
        <span className="ms-auto text-sm">
          <MoneyText value={order.total} />
        </span>
      </div>

      {inDrawer ? (
        <Tabs
          value={mobileTab}
          onValueChange={(value) => {
            if (value === "summary" || value === "history") setMobileTab(value)
          }}
        >
          <TabsList aria-label="Order preview" className="w-full">
            <TabsTrigger value="summary">Summary</TabsTrigger>
            <TabsTrigger value="history">History</TabsTrigger>
          </TabsList>
          <TabsContent value="summary">
            <div className="flex flex-col gap-6">
              {orderLines}
              {mobileTab === "summary" ? orderHistory : null}
            </div>
          </TabsContent>
          <TabsContent value="history">
            <div className="flex flex-col gap-6">
              {mobileTab === "history" ? orderHistory : null}
            </div>
          </TabsContent>
        </Tabs>
      ) : (
        <>
          {orderLines}
          {orderHistory}
        </>
      )}

      {inDrawer ? (
        <Button
          variant="outline"
          className="w-full xl:hidden"
          onClick={() => onOpen(order)}
        >
          Open full order
        </Button>
      ) : null}
      {canReceive && onReceive ? (
        <Button className="mt-auto w-full" onClick={() => onReceive(order)}>
          Receive remaining items
        </Button>
      ) : null}
    </div>
  )
}

export function PurchaseOrderBrowser({
  orders,
  onOpen,
  onReceive,
}: {
  orders: PurchaseOrderSummary[]
  onOpen: (order: PurchaseOrder) => void
  /** Absent when the person may not record purchases. */
  onReceive?: (order: PurchaseOrder) => void
}) {
  const [search, setSearch] = useState("")
  const [status, setStatus] = useState<StatusFilter>("all")
  const [sort, setSort] = useState("updated")
  const isCompact = useCompactOrderBrowser()
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [drawerOpen, setDrawerOpen] = useState(false)
  const visibleOrders = useMemo(() => {
    const term = search.trim().toLocaleLowerCase()
    return orders
      .filter(
        (order) =>
          matchesStatus(order, status) &&
          (!term ||
            [
              order.order_number,
              order.supplier_name,
              order.supplier_reference,
            ].some((value) => value.toLocaleLowerCase().includes(term)))
      )
      .sort((first, second) =>
        sort === "oldest"
          ? first.updated_at.localeCompare(second.updated_at)
          : second.updated_at.localeCompare(first.updated_at)
      )
  }, [orders, search, status, sort])
  const activeId = visibleOrders.some((order) => order.id === selectedId)
    ? selectedId
    : (visibleOrders[0]?.id ?? null)
  const detail = useQuery({
    queryKey: keys.purchaseOrder(activeId ?? ""),
    queryFn: () => fetchPurchaseOrder(activeId!),
    enabled: Boolean(activeId),
  })
  const hasFilters = Boolean(search.trim()) || status !== "all"

  return (
    <div className="flex min-w-0 flex-col gap-4">
      <div className="flex flex-wrap items-center gap-2 md:gap-3">
        <SearchField
          className="min-w-0 flex-1 basis-full lg:basis-64"
          aria-label="Search purchase orders"
          value={search}
          onValueChange={setSearch}
          placeholder="Search orders or suppliers"
        />
        <label htmlFor="purchase-order-status" className="sr-only">
          Filter by status
        </label>
        <div className="w-40! shrink-0 max-[360px]:w-36!">
          <AppSelect
            id="purchase-order-status"
            value={status}
            onChange={(value) => setStatus(value as StatusFilter)}
            placeholder="All statuses"
            options={[
              { value: "all", label: "All statuses" },
              { value: "draft", label: "Draft" },
              { value: "confirmed", label: "Confirmed" },
              { value: "partial", label: "Partially received" },
              { value: "received", label: "Fully received" },
              { value: "cancelled", label: "Cancelled" },
            ]}
          />
        </div>
        <span className="ms-auto hidden text-xs text-muted-foreground tabular-nums xl:inline">
          {visibleOrders.length}{" "}
          {visibleOrders.length === 1 ? "order" : "orders"}
        </span>
        <label htmlFor="purchase-order-sort" className="sr-only">
          Sort orders
        </label>
        <div className="w-32! shrink-0 max-[360px]:w-28!">
          <AppSelect
            id="purchase-order-sort"
            value={sort}
            onChange={setSort}
            placeholder="Newest"
            options={[
              { value: "updated", label: "Newest" },
              { value: "oldest", label: "Oldest" },
            ]}
          />
        </div>
      </div>

      {visibleOrders.length === 0 ? (
        <Empty
          className="min-h-64"
          kind={hasFilters ? "no-results" : "nothing-yet"}
        >
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <HugeiconsIcon icon={ShoppingBag01Icon} aria-hidden="true" />
            </EmptyMedia>
            <EmptyTitle>
              {hasFilters ? "No matching orders" : "No purchase orders yet"}
            </EmptyTitle>
            <EmptyDescription>
              {hasFilters
                ? "Try another search or status."
                : "Create a draft to plan an order from a supplier."}
            </EmptyDescription>
          </EmptyHeader>
          {hasFilters && (
            <EmptyContent>
              <Button
                variant="outline"
                onClick={() => {
                  setSearch("")
                  setStatus("all")
                }}
              >
                Clear filters
              </Button>
            </EmptyContent>
          )}
        </Empty>
      ) : (
        <div className="grid min-w-0 items-start gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(20rem,24rem)]">
          <RecordPanel className="min-w-0">
            <div className="hidden grid-cols-[minmax(6rem,1.1fr)_minmax(6rem,1fr)_minmax(4.5rem,0.7fr)_minmax(5rem,0.9fr)_minmax(5rem,0.8fr)_minmax(5rem,0.7fr)] gap-2 border-b bg-muted/40 px-4 py-3 text-xs font-medium text-muted-foreground xl:grid">
              <span>Order</span>
              <span>Supplier</span>
              <span>Status</span>
              <span>Receiving</span>
              <span className="text-end">Total</span>
              <span className="text-end">Updated</span>
            </div>
            <div className="divide-y">
              {visibleOrders.map((order) => (
                <button
                  key={order.id}
                  type="button"
                  aria-label={`Preview ${order.order_number}`}
                  aria-current={activeId === order.id ? "true" : undefined}
                  onClick={() => {
                    setSelectedId(order.id)
                    if (isCompact) setDrawerOpen(true)
                  }}
                  className={`w-full min-w-0 px-4 py-4 text-start transition-colors hover:bg-muted/50 focus-visible:outline-2 focus-visible:outline-primary ${activeId === order.id ? "bg-primary/5" : ""}`}
                >
                  <div className="flex items-start gap-2 xl:grid xl:grid-cols-[minmax(6rem,1.1fr)_minmax(6rem,1fr)_minmax(4.5rem,0.7fr)_minmax(5rem,0.9fr)_minmax(5rem,0.8fr)_minmax(5rem,0.7fr)] xl:items-center xl:gap-2">
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-medium">
                        {order.order_number}
                      </p>
                      <p className="truncate text-sm text-muted-foreground xl:hidden">
                        {order.supplier_name}
                      </p>
                      <p className="text-xs text-muted-foreground xl:hidden">
                        {order.line_count}{" "}
                        {order.line_count === 1 ? "line" : "lines"}
                      </p>
                    </div>
                    <div className="hidden min-w-0 xl:block">
                      <p className="truncate text-sm">{order.supplier_name}</p>
                      <p className="truncate text-xs text-muted-foreground">
                        {order.supplier_reference ||
                          `${order.line_count} lines`}
                      </p>
                    </div>
                    <Badge
                      variant="secondary"
                      className="hidden xl:inline-flex"
                    >
                      {statusLabel(order.status)}
                    </Badge>
                    <span className="hidden text-xs text-muted-foreground xl:block">
                      {receiptLabel(order.receipt_status)}
                    </span>
                    <div className="flex shrink-0 items-center gap-2 xl:justify-end">
                      <span className="text-sm">
                        <MoneyText value={order.total} />
                      </span>
                      <HugeiconsIcon
                        icon={ArrowRight01Icon}
                        aria-hidden="true"
                        className="size-4 text-muted-foreground xl:hidden rtl:rotate-180"
                      />
                    </div>
                    <span className="hidden text-end text-xs text-muted-foreground xl:block">
                      {formatQatar(order.updated_at).split(",")[0]}
                    </span>
                  </div>
                  <div className="mt-2 flex items-center gap-2 text-xs xl:hidden">
                    <Badge variant="secondary">
                      {statusLabel(order.status)}
                    </Badge>
                    <span className="text-muted-foreground">
                      {receiptLabel(order.receipt_status)}
                    </span>
                    <span className="ms-auto text-muted-foreground">
                      {formatQatar(order.updated_at).split(",")[0]}
                    </span>
                  </div>
                </button>
              ))}
            </div>
          </RecordPanel>
          <RecordPanel
            render={<aside />}
            className="hidden min-w-0 xl:block"
            aria-label="Selected purchase order"
          >
            <QueryGate
              isPending={detail.isPending}
              error={detail.error}
              onRetry={() => detail.refetch()}
              isRetrying={detail.isFetching}
              errorTitle="Could not load order details"
            >
              {detail.data ? (
                <OrderPreview
                  key={detail.data.id}
                  order={detail.data}
                  onOpen={onOpen}
                  onReceive={onReceive}
                />
              ) : null}
            </QueryGate>
          </RecordPanel>
        </div>
      )}

      {isCompact ? (
        <Drawer open={drawerOpen} onOpenChange={setDrawerOpen} showSwipeHandle>
          <DrawerContent className="xl:hidden">
            <DrawerClose
              aria-label="Close order preview"
              render={
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  className="absolute end-4 top-5 z-10"
                />
              }
            >
              <HugeiconsIcon
                icon={Cancel01Icon}
                className="size-4 text-muted-foreground"
                aria-hidden="true"
              />
            </DrawerClose>
            <DrawerHeader className="sr-only">
              <DrawerTitle>Purchase order preview</DrawerTitle>
              <DrawerDescription>
                Order lines and receiving history
              </DrawerDescription>
            </DrawerHeader>
            <div className="min-h-0 overflow-y-auto">
              <QueryGate
                isPending={detail.isPending}
                error={detail.error}
                onRetry={() => detail.refetch()}
                isRetrying={detail.isFetching}
                errorTitle="Could not load order details"
              >
                {detail.data ? (
                  <OrderPreview
                    key={detail.data.id}
                    order={detail.data}
                    onOpen={onOpen}
                    onReceive={onReceive}
                    inDrawer
                  />
                ) : null}
              </QueryGate>
            </div>
          </DrawerContent>
        </Drawer>
      ) : null}
    </div>
  )
}
