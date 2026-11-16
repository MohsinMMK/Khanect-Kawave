import { useMemo, useState, type ReactNode } from "react"
import { useQuery } from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"
import { HugeiconsIcon, type IconSvgElement } from "@hugeicons/react"
import {
  Activity01Icon,
  Building03Icon,
  Cancel01Icon,
  DeliveryReturn01Icon,
  DeliveryTruck01Icon,
  InformationCircleIcon,
  LeftToRightListBulletIcon,
  Money03Icon,
  Package01Icon,
  PackageReceive01Icon,
  PencilEdit02Icon,
  ShoppingBag01Icon,
  Task01Icon,
} from "@hugeicons/core-free-icons"

import { DatabaseReadCell } from "@/components/database/database-cells"
import { DatabaseInlineTable } from "@/components/database/database-inline-table"
import type { DatabaseColumn } from "@/components/database/database-model"
import {
  DatabasePageTitle,
  DatabasePeek,
  DatabaseProperties,
} from "@/components/database/database-page"
import { useDatabasePeekExit } from "@/components/database/use-database-peek-exit"
import { useDatabaseViews } from "@/components/database/use-database-views"
import { IconTile } from "@/components/icon-tile"
import { MoneyText } from "@/components/money-text"
import { ErrorAlert, QueryGate } from "@/components/query-state"
import {
  RecordPage,
  RecordPageTabs,
  StaleRecordAlert,
} from "@/components/record-page"
import {
  NotAdded,
  RecordRow,
  RecordSection,
  RecordSections,
} from "@/components/record-profile"
import {
  ActionChipLabel,
  RecordActionChips,
  ShowOnCalendarItem,
} from "@/components/record-sheet-parts"
import {
  ACTION_PICKER_WORDS,
  type SheetLayout,
  type SheetLayoutChoice,
} from "@/components/record-sheet-model"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import { Button, buttonVariants } from "@/components/ui/button"
import { DatabasePageBody } from "@/components/ui/database"
import {
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuSeparator,
} from "@/components/ui/dropdown-menu"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { RecordActionsMenu } from "@/features/sales-documents/record-actions-menu"
import { fetchPurchaseOrder } from "@/lib/api"
import { isNotFound } from "@/lib/http"
import { displayQuantity, formatMoney } from "@/lib/money"
import { formatPostedOn } from "@/lib/posted-on"
import { formatShop, shopDay } from "@/lib/shop-time"
import { keys } from "@/lib/query-keys"
import type {
  PurchaseOrder,
  PurchaseOrderLine,
  PurchaseOrderSummary,
} from "@/lib/types"

import {
  DEFAULT_PURCHASE_ORDER_VIEWS,
  PURCHASE_ORDER_VIEWS_STORAGE_KEY,
  purchaseOrderColumns,
} from "./purchase-order-database"

type OrderSection = "details" | "items" | "history"

type OrderAction = "receive" | "edit" | "return"

/** The page's one-tap actions, in chip and + Action picker order. */
const ORDER_ACTIONS: readonly {
  value: OrderAction
  label: string
  description: string
  icon: IconSvgElement
}[] = [
  {
    value: "receive",
    label: "Receive",
    description: "Record the items that arrived",
    icon: PackageReceive01Icon,
  },
  {
    value: "edit",
    label: "Edit",
    description: "Change a draft's supplier, items or costs",
    icon: PencilEdit02Icon,
  },
  {
    value: "return",
    label: "Return",
    description: "Send received items back to the supplier",
    icon: DeliveryReturn01Icon,
  },
]

const DEFAULT_ORDER_ACTIONS: readonly OrderAction[] = ORDER_ACTIONS.map(
  (action) => action.value
)

const ACTIONS_STORAGE_KEY = "kawave.purchase-orders.sheet-actions"
const ORDER_LINES_STORAGE_KEY = "kawave.purchase-orders.order-lines.views.v1"
export const PURCHASE_ORDER_LAYOUT_STORAGE_KEY =
  "kawave.purchase-orders.sheet-layout"

function canReceiveOrder(order: PurchaseOrder): boolean {
  return (
    order.status === "confirmed" && order.receipt_status !== "fully_received"
  )
}

function canCancelOrder(order: PurchaseOrder): boolean {
  return order.status !== "cancelled" && order.receipts.length === 0
}

/** The register row a loaded order reads as, for its properties. */
function orderSummaryOf(order: PurchaseOrder): PurchaseOrderSummary {
  return {
    id: order.id,
    order_number: order.order_number,
    supplier_id: order.supplier_id,
    supplier_name: order.supplier_name,
    supplier_reference: order.supplier_reference,
    status: order.status,
    version: order.version,
    total: order.total,
    line_count: order.lines.length,
    receipt_status: order.receipt_status,
    updated_at: order.updated_at,
  }
}

/**
 * A purchase order's page (`order=<id>`), the shared database peek
 * (DESIGN.md "Database views"): the order number, Receive, Edit and Return
 * as one-tap chips, the register's columns as properties, then Details,
 * Items and History. Its ⋯ menu holds the order's other links and Cancel
 * or Discard draft. Receiving, editing and returning open their own task
 * sheets. A received or cancelled order only shows. With
 * `presentation="page"` (the viewer chose Full page) the order fills the
 * page in place of the register: the page on the left, Items and History
 * on the right.
 */
export function PurchaseOrderSheet({
  orderId,
  row,
  onClose,
  onEdit,
  onReceive,
  onReturn,
  onCancel,
  cancelPending,
  cancelError,
  labels,
  sheetLayout,
  presentation = "drawer",
  onBack,
  ids,
  onSwitch,
}: {
  orderId: string | undefined
  /** The register row when it is loaded: shows the page at once. */
  row: PurchaseOrderSummary | undefined
  onClose: () => void
  /** Each action is absent when the person may not record purchases. */
  onEdit?: (order: PurchaseOrder) => void
  onReceive?: (order: PurchaseOrder) => void
  onReturn?: (order: PurchaseOrder) => void
  onCancel?: (order: PurchaseOrder) => void
  cancelPending: boolean
  cancelError: unknown
  /** Labels to print after a receipt, shown above the sections. */
  labels?: ReactNode
  /** The viewer's Drawer or Full page choice, held by the register. */
  sheetLayout: SheetLayoutChoice
  presentation?: "drawer" | "page"
  /** The full page's Back; closes the order when left out. */
  onBack?: () => void
  /** The rows the register's view shows, for previous and next. */
  ids?: readonly string[]
  onSwitch?: (id: string) => void
}) {
  const page = presentation === "page"
  // The closing peek keeps the last order on screen while it slides away.
  const [last, setLast] = useState({ orderId, row })
  if (orderId && (orderId !== last.orderId || row !== last.row)) {
    setLast({ orderId, row })
  }
  const shownId = orderId ?? last.orderId
  const shownRow = orderId ? row : last.row
  const exit = useDatabasePeekExit(Boolean(orderId) && !page)
  const detail = useQuery({
    queryKey: keys.purchaseOrder(shownId ?? ""),
    queryFn: () => fetchPurchaseOrder(shownId ?? ""),
    enabled: Boolean(shownId),
  })
  const order = detail.data?.id === shownId ? detail.data : undefined
  const listRow = shownRow?.id === shownId ? shownRow : undefined
  const summary = order ? orderSummaryOf(order) : listRow

  // An order the shop does not have cannot appear by trying again.
  const loading =
    !summary && isNotFound(detail.error) ? (
      <ErrorAlert
        error={detail.error}
        title="Purchase order not found"
        recovery="This purchase order could not be found. Search for it in Purchase orders."
      />
    ) : (
      <QueryGate
        isPending={!summary && detail.isPending}
        error={summary ? null : detail.error}
        onRetry={() => void detail.refetch()}
        isRetrying={detail.isFetching}
        errorTitle="Could not load order details"
      >
        {null}
      </QueryGate>
    )
  const alerts = (
    <>
      <StaleRecordAlert query={detail} noun="purchase order" />
      {cancelError ? (
        <ErrorAlert
          error={cancelError}
          title="Could not cancel purchase order"
          recovery="Reload the order before trying again if someone else changed it. Orders with saved receipts cannot be cancelled."
        />
      ) : null}
      {labels}
    </>
  )
  const chips = (rows: boolean) =>
    order ? (
      <OrderActionChips
        order={order}
        onEdit={onEdit}
        onReceive={onReceive}
        onReturn={onReturn}
        rows={rows}
      />
    ) : null
  const menu = (place: "peek" | "page", layout: SheetLayout) =>
    summary ? (
      <OrderActionsMenu
        place={place}
        number={summary.order_number}
        supplierId={summary.supplier_id}
        order={order}
        layout={layout}
        showLayout={sheetLayout.showMenu}
        onLayoutChange={sheetLayout.setLayout}
        onCancel={onCancel}
        cancelPending={cancelPending}
      />
    ) : null

  if (page)
    return (
      <RecordPage
        label="Purchase order"
        onBack={onBack ?? onClose}
        headerActions={menu("page", "page") ?? undefined}
        aside={
          order ? (
            <OrderSections key={order.id} layout="page" order={order} />
          ) : undefined
        }
      >
        <DatabasePageBody>
          {summary ? (
            <>
              {/* The page title names the order; the heading is for
                  screen readers. */}
              <h1 className="sr-only">
                <bdi>{summary.order_number}</bdi>
              </h1>
              <OrderRecordBody
                key={summary.id}
                row={summary}
                chips={chips(true)}
                alerts={alerts}
              >
                {order ? <OrderDetails order={order} /> : loading}
              </OrderRecordBody>
            </>
          ) : (
            loading
          )}
        </DatabasePageBody>
      </RecordPage>
    )

  if (!exit.shown || !shownId) return null
  return (
    <DatabasePeek
      label={`${summary?.order_number ?? "Purchase order"}, purchase order page`}
      noun="purchase order"
      ids={ids}
      currentId={shownId}
      onSwitch={onSwitch}
      onClose={onClose}
      closing={exit.closing}
      editedAt={summary?.updated_at}
      actions={menu("peek", sheetLayout.layout)}
    >
      {summary ? (
        <OrderRecordBody
          key={summary.id}
          row={summary}
          chips={chips(false)}
          alerts={alerts}
        >
          {order ? (
            <OrderSections key={order.id} layout="sheet" order={order} />
          ) : (
            loading
          )}
        </OrderRecordBody>
      ) : (
        loading
      )}
    </DatabasePeek>
  )
}

/**
 * The order's page, like a Notion database page: its tile and number (read
 * only: numbering is the server's), the one-tap actions, the properties,
 * then what follows (the sections, or the details on the full page).
 */
function OrderRecordBody({
  row,
  chips,
  alerts,
  children,
}: {
  row: PurchaseOrderSummary
  chips: ReactNode
  alerts: ReactNode
  children?: ReactNode
}) {
  return (
    <div className="flex min-w-0 flex-col gap-6">
      <div className="flex flex-col gap-4">
        <DatabasePageTitle
          leading={
            <IconTile size="hero">
              <HugeiconsIcon icon={Task01Icon} aria-hidden="true" />
            </IconTile>
          }
          value={row.order_number}
          label="Order number"
        />
        {chips ? <div className="ps-6">{chips}</div> : null}
        <OrderProperties row={row} />
      </div>
      {alerts}
      {children}
    </div>
  )
}

/**
 * The Purchase orders register's columns as the page's properties, in the
 * open view's order and names. Every value only shows: an order changes
 * through Edit, Receive or Cancel.
 */
function OrderProperties({ row }: { row: PurchaseOrderSummary }) {
  const views = useDatabaseViews(
    PURCHASE_ORDER_VIEWS_STORAGE_KEY,
    DEFAULT_PURCHASE_ORDER_VIEWS,
    "status"
  )
  const columns = useMemo(() => purchaseOrderColumns(), [])
  return (
    <DatabaseProperties
      row={row}
      columns={columns}
      views={views}
      label="Purchase order properties"
      idPrefix={`purchase-order-${row.id}`}
    />
  )
}

/**
 * The order's ⋯ menu in the peek's bar or on the full page's header band:
 * the Drawer or Full page choice, the order's links, then Cancel order or
 * Discard draft. The confirmation sits beside the menu, so it stays open
 * once the menu has closed.
 */
function OrderActionsMenu({
  place,
  number,
  supplierId,
  order,
  layout,
  showLayout,
  onLayoutChange,
  onCancel,
  cancelPending,
}: {
  place: "peek" | "page"
  number: string
  supplierId: string
  /** The loaded order: Cancel waits for it. */
  order: PurchaseOrder | undefined
  layout: SheetLayout
  showLayout: boolean
  onLayoutChange: (layout: SheetLayout) => void
  onCancel?: (order: PurchaseOrder) => void
  cancelPending: boolean
}) {
  const [confirmingCancel, setConfirmingCancel] = useState(false)
  const discarding = order?.status === "draft"
  return (
    <>
      <RecordActionsMenu
        label={`More for ${number}`}
        place={place}
        layout={layout}
        showLayout={showLayout}
        onLayoutChange={onLayoutChange}
      >
        <DropdownMenuGroup>
          <DropdownMenuItem render={<Link to="/purchases" />}>
            <HugeiconsIcon icon={ShoppingBag01Icon} aria-hidden="true" />
            View purchases
          </DropdownMenuItem>
          <DropdownMenuItem
            render={<Link to="/suppliers" search={{ supplier: supplierId }} />}
          >
            <HugeiconsIcon icon={Building03Icon} aria-hidden="true" />
            Open supplier
          </DropdownMenuItem>
          <ShowOnCalendarItem day={shopDay(order?.created_at)} />
        </DropdownMenuGroup>
        {order && onCancel && canCancelOrder(order) ? (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuGroup>
              <DropdownMenuItem
                variant="destructive"
                disabled={cancelPending}
                onClick={() => setConfirmingCancel(true)}
              >
                <HugeiconsIcon icon={Cancel01Icon} aria-hidden="true" />
                {discarding ? "Discard draft" : "Cancel order"}
              </DropdownMenuItem>
            </DropdownMenuGroup>
          </>
        ) : null}
      </RecordActionsMenu>
      {order && onCancel ? (
        <AlertDialog open={confirmingCancel} onOpenChange={setConfirmingCancel}>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>
                {discarding
                  ? `Discard draft ${order.order_number}?`
                  : `Cancel order ${order.order_number}?`}
              </AlertDialogTitle>
              <AlertDialogDescription>
                {discarding
                  ? "This draft can no longer be edited or confirmed."
                  : "This order can no longer be received. Stock does not change."}
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>
                {discarding ? "Keep draft" : "Keep order"}
              </AlertDialogCancel>
              <AlertDialogAction
                variant="destructive"
                disabled={cancelPending}
                onClick={() => {
                  setConfirmingCancel(false)
                  onCancel(order)
                }}
              >
                {discarding ? "Discard draft" : "Cancel order"}
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      ) : null}
    </>
  )
}

/**
 * The one-tap actions: Receive (a confirmed order with items still to
 * come), Edit (a draft) and Return (an order with saved receipts). An
 * action the order cannot take leaves its chip out, so a received or
 * cancelled order only shows.
 */
function OrderActionChips({
  order,
  onEdit,
  onReceive,
  onReturn,
  rows,
}: {
  order: PurchaseOrder
  onEdit?: (order: PurchaseOrder) => void
  onReceive?: (order: PurchaseOrder) => void
  onReturn?: (order: PurchaseOrder) => void
  /** The full page lays the chips out in rows. */
  rows: boolean
}) {
  function chip(action: OrderAction): ReactNode {
    switch (action) {
      case "receive":
        return onReceive && canReceiveOrder(order) ? (
          <Button
            type="button"
            variant="view-chip"
            size="view-chip"
            aria-label="Receive items"
            onClick={() => onReceive(order)}
          >
            <ActionChipLabel icon={PackageReceive01Icon} label="Receive" />
          </Button>
        ) : null
      case "edit":
        return onEdit && order.status === "draft" ? (
          <Button
            type="button"
            variant="view-chip"
            size="view-chip"
            aria-label="Edit draft"
            onClick={() => onEdit(order)}
          >
            <ActionChipLabel icon={PencilEdit02Icon} label="Edit" />
          </Button>
        ) : null
      case "return":
        return onReturn && order.receipts.length > 0 ? (
          <Button
            type="button"
            variant="view-chip"
            size="view-chip"
            aria-label="Return to supplier"
            onClick={() => onReturn(order)}
          >
            <ActionChipLabel icon={DeliveryReturn01Icon} label="Return" />
          </Button>
        ) : null
    }
  }
  return (
    <RecordActionChips
      label="Purchase order actions"
      actions={ORDER_ACTIONS}
      defaults={DEFAULT_ORDER_ACTIONS}
      storageKey={ACTIONS_STORAGE_KEY}
      words={ACTION_PICKER_WORDS}
      rows={rows}
      chip={chip}
    />
  )
}

/**
 * The order's tabs: Details, Items and History in the peek; Items and
 * History on the full page, which shows the details in its left column.
 */
function OrderSections({
  layout,
  order,
}: {
  layout: "sheet" | "page"
  order: PurchaseOrder
}) {
  const fullPage = layout === "page"
  const [section, setSection] = useState<OrderSection>("details")
  const shownSection: OrderSection =
    fullPage && section === "details" ? "items" : section
  const panelClass = fullPage ? "mt-0" : "mt-2"
  return (
    <Tabs
      value={shownSection}
      onValueChange={(value) => setSection(value as OrderSection)}
      className="min-w-0"
    >
      <RecordPageTabs
        layout={layout}
        list={
          <TabsList variant="scroll" aria-label="Purchase order sections">
            {fullPage ? null : (
              <TabsTrigger value="details">
                <HugeiconsIcon
                  icon={InformationCircleIcon}
                  aria-hidden="true"
                />
                Details
              </TabsTrigger>
            )}
            <TabsTrigger value="items">
              <HugeiconsIcon
                icon={LeftToRightListBulletIcon}
                aria-hidden="true"
              />
              Items
            </TabsTrigger>
            <TabsTrigger value="history">
              <HugeiconsIcon icon={Activity01Icon} aria-hidden="true" />
              History
            </TabsTrigger>
          </TabsList>
        }
      >
        {fullPage ? null : (
          <TabsContent value="details" className="mt-2">
            <OrderDetails order={order} />
          </TabsContent>
        )}
        <TabsContent value="items" className={panelClass}>
          <OrderLines order={order} />
        </TabsContent>
        <TabsContent value="history" className={panelClass}>
          <OrderHistory order={order} />
        </TabsContent>
      </RecordPageTabs>
    </Tabs>
  )
}

/**
 * What the properties leave out: the supplier's profile, the notes, when
 * the order changed and the receipts saved against it.
 */
function OrderDetails({ order }: { order: PurchaseOrder }) {
  return (
    <RecordSections>
      <RecordSection title="Order">
        <RecordRow label="Supplier">
          <Link
            to="/suppliers"
            search={{ supplier: order.supplier_id }}
            className={buttonVariants({
              variant: "link",
              size: "text-link",
              className: "min-w-0",
            })}
          >
            <span className="truncate">{order.supplier_name}</span>
          </Link>
        </RecordRow>
        <RecordRow label="Notes">
          {order.memo.trim() ? order.memo : <NotAdded />}
        </RecordRow>
        <RecordRow label="Created on">
          {formatPostedOn(order.created_at)}
        </RecordRow>
        {order.confirmed_at ? (
          <RecordRow label="Confirmed on">
            {formatPostedOn(order.confirmed_at)}
          </RecordRow>
        ) : null}
        {order.cancelled_at ? (
          <RecordRow label="Cancelled on">
            {formatPostedOn(order.cancelled_at)}
          </RecordRow>
        ) : null}
      </RecordSection>
      <RecordSection title="Saved receipts">
        {order.receipts.length > 0 ? (
          order.receipts.map((receipt) => (
            <RecordRow
              key={receipt.id}
              label={formatPostedOn(receipt.posted_at)}
            >
              <span className="flex min-w-0 flex-1 items-center justify-between gap-2">
                <Link
                  to="/documents/$documentId"
                  params={{ documentId: receipt.document_id }}
                  className={buttonVariants({
                    variant: "link",
                    size: "text-link",
                    className: "min-w-0",
                  })}
                >
                  <span className="truncate">{receipt.document_number}</span>
                </Link>
                <MoneyText value={receipt.total} />
              </span>
            </RecordRow>
          ))
        ) : (
          <RecordRow label="Received">
            <NotAdded>Nothing received yet</NotAdded>
          </RecordRow>
        )}
      </RecordSection>
      {order.receipts.length > 0 ? (
        <p className="text-sm text-muted-foreground">
          Returns to suppliers are separate documents and do not reopen the
          ordered quantity.
        </p>
      ) : null}
    </RecordSections>
  )
}

function lineQuantity(line: PurchaseOrderLine, quantity: string) {
  const unit = line.base_unit_symbol ? ` ${line.base_unit_symbol}` : ""
  return `${displayQuantity(quantity)}${unit}`
}

function quantityColumn(
  id: string,
  label: string,
  icon: IconSvgElement,
  quantity: (line: PurchaseOrderLine) => string
): DatabaseColumn<PurchaseOrderLine> {
  return {
    id,
    type: "quantity",
    noRules: true,
    label,
    icon,
    width: 130,
    numeric: true,
    value: (line) => Number(quantity(line)),
    preview: (line) => lineQuantity(line, quantity(line)),
    cell: (line) => (
      <DatabaseReadCell numeric>
        <bdi dir="ltr">{lineQuantity(line, quantity(line))}</bdi>
      </DatabaseReadCell>
    ),
  }
}

// A saved order's lines are fixed: typed, with no filter rules.
const ORDER_LINE_COLUMNS: readonly DatabaseColumn<PurchaseOrderLine>[] = [
  {
    id: "item",
    type: "text",
    noRules: true,
    label: "Item",
    icon: Package01Icon,
    width: 260,
    title: true,
    value: (line) => `${line.product_name} · ${line.variant_name}`,
    cell: (line, wrapped) => (
      <span className="flex min-w-0 flex-1 items-center ps-2">
        <DatabaseReadCell wrapped={wrapped}>
          <bdi className="truncate font-medium">
            {line.product_name} · {line.variant_name}
          </bdi>
          <span className="truncate text-muted-foreground">
            <bdi>{line.sku}</bdi>
          </span>
        </DatabaseReadCell>
      </span>
    ),
  },
  quantityColumn(
    "ordered",
    "Ordered",
    LeftToRightListBulletIcon,
    (line) => line.quantity
  ),
  quantityColumn(
    "received",
    "Received",
    PackageReceive01Icon,
    (line) => line.received_quantity
  ),
  quantityColumn(
    "remaining",
    "Still to come",
    DeliveryTruck01Icon,
    (line) => line.remaining_quantity
  ),
  {
    id: "cost",
    type: "money",
    noRules: true,
    label: "Unit cost",
    icon: Money03Icon,
    width: 130,
    numeric: true,
    money: true,
    format: (value) => formatMoney(String(value)),
    value: (line) => Number(line.unit_cost),
    cell: (line) => (
      <DatabaseReadCell numeric>
        <MoneyText value={line.unit_cost} />
      </DatabaseReadCell>
    ),
  },
]

/**
 * Each line: ordered, received and still to come, with the order total.
 * Also the register row's unfolded lines (`PURCHASE_ORDER_LINES_DETAIL`),
 * stacked on phones there.
 */
export function OrderLines({
  order,
  stackOnPhones = false,
}: {
  order: PurchaseOrder
  stackOnPhones?: boolean
}) {
  return (
    <DatabaseInlineTable
      label="Order lines"
      storageKey={ORDER_LINES_STORAGE_KEY}
      columns={ORDER_LINE_COLUMNS}
      rows={order.lines}
      rowId={(line) => line.id}
      rowLabel={(line) => `${line.product_name} · ${line.variant_name}`}
      empty="This order has no lines."
      footer={
        <span>
          Order total <MoneyText value={order.total} />
        </span>
      }
      stackOnPhones={stackOnPhones}
    />
  )
}

/** When the order was drafted, confirmed, received and cancelled. */
function OrderHistory({ order }: { order: PurchaseOrder }) {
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
      documentNumber: receipt.document_number,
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
  return (
    <ol aria-label="Order history" className="flex flex-col">
      {events.map((event) => (
        <li
          key={event.key}
          className="flex min-w-0 flex-col gap-1 py-2 text-sm"
        >
          <span className="font-medium">{event.label}</span>
          <span className="text-xs text-muted-foreground">
            {formatShop(event.at)} · {event.description}
          </span>
          {"documentId" in event && event.documentId ? (
            <Link
              to="/documents/$documentId"
              params={{ documentId: event.documentId }}
              aria-label={`View purchase ${event.documentNumber}`}
              className={buttonVariants({ variant: "link", size: "text-link" })}
            >
              View purchase
            </Link>
          ) : null}
        </li>
      ))}
    </ol>
  )
}
