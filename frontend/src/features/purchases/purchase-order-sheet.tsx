import { useState, type ReactNode } from "react"
import { useQuery } from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"
import { HugeiconsIcon } from "@hugeicons/react"
import {
  Activity01Icon,
  Calendar03Icon,
  DeliveryTruck01Icon,
  InformationCircleIcon,
  LeftToRightListBulletIcon,
  Money03Icon,
  Note01Icon,
  PackageReceive01Icon,
  PencilEdit02Icon,
  ShoppingBag01Icon,
  Tag01Icon,
  Task01Icon,
  UserCircleIcon,
} from "@hugeicons/core-free-icons"

import { FormSheet } from "@/components/form-sheet"
import { IconTile } from "@/components/icon-tile"
import { MoneyText } from "@/components/money-text"
import { ErrorAlert, QueryGate } from "@/components/query-state"
import {
  NotAdded,
  RecordProfileColumns,
  RecordRow,
  RecordSection,
  RecordSections,
} from "@/components/record-profile"
import {
  ActionChipLabel,
  RecordActionChips,
  SheetLayoutMenu,
  SheetMoreMenu,
} from "@/components/record-sheet-parts"
import {
  ACTION_PICKER_WORDS,
  useSheetLayout,
} from "@/components/record-sheet-model"
import { RecordsTable } from "@/components/records-table"
import { StatusDot } from "@/components/register-cells"
import { type RegisterViewDefinition } from "@/components/register-view-tabs"
import { Button } from "@/components/ui/button"
import {
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuSeparator,
} from "@/components/ui/dropdown-menu"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { fetchPurchaseOrder } from "@/lib/api"
import { displayQuantity } from "@/lib/money"
import { formatPostedOn } from "@/lib/posted-on"
import { formatQatar } from "@/lib/qatar"
import { keys } from "@/lib/query-keys"
import type { PurchaseOrder, PurchaseOrderSummary } from "@/lib/types"

import {
  orderStatusLabel,
  orderStatusTone,
  receivingLabel,
  receivingTone,
} from "./purchase-order-search"

type OrderSection = "details" | "items" | "history"

type OrderAction = "receive" | "edit"

/** The header's one-tap actions, in chip and + Action picker order. */
const ORDER_ACTIONS: readonly RegisterViewDefinition<OrderAction>[] = [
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
]

const DEFAULT_ORDER_ACTIONS: readonly OrderAction[] = ORDER_ACTIONS.map(
  (action) => action.value
)

const ACTIONS_STORAGE_KEY = "kawave.purchase-orders.sheet-actions"
const LAYOUT_STORAGE_KEY = "kawave.purchase-orders.sheet-layout"

function canReceiveOrder(order: PurchaseOrder): boolean {
  return (
    order.status === "confirmed" && order.receipt_status !== "fully_received"
  )
}

function canCancelOrder(order: PurchaseOrder): boolean {
  return order.status !== "cancelled" && order.receipts.length === 0
}

/**
 * A purchase order over the register (`order=<id>`), laid out like the
 * customer sheet: the order number and supplier in the header, Receive and
 * Edit as one-tap actions, then Details, Items and History. Cancelling or
 * discarding sits in More. Receiving and editing open their own task
 * sheets. The header can switch between a drawer and a full-width page that
 * keeps the details on the left; phones always get a tall bottom drawer.
 */
export function PurchaseOrderSheet({
  orderId,
  row,
  onClose,
  onEdit,
  onReceive,
  onCancel,
  cancelPending,
  cancelError,
  labels,
}: {
  orderId: string | undefined
  /** The register row when it is loaded: shows the header at once. */
  row: PurchaseOrderSummary | undefined
  onClose: () => void
  /** Each action is absent when the person may not record purchases. */
  onEdit?: (order: PurchaseOrder) => void
  onReceive?: (order: PurchaseOrder) => void
  onCancel?: (order: PurchaseOrder) => void
  cancelPending: boolean
  cancelError: unknown
  /** Labels to print after a receipt, shown above the sections. */
  labels?: ReactNode
}) {
  const open = Boolean(orderId)
  // A closing sheet keeps the order it showed until it has slid away.
  const [shownId, setShownId] = useState(orderId)
  if (orderId && orderId !== shownId) setShownId(orderId)
  const viewId = orderId ?? shownId
  const sheetLayout = useSheetLayout(LAYOUT_STORAGE_KEY)
  const fullPage = sheetLayout.fullPage
  const detail = useQuery({
    queryKey: keys.purchaseOrder(viewId ?? ""),
    queryFn: () => fetchPurchaseOrder(viewId ?? ""),
    enabled: Boolean(viewId),
  })
  const order = detail.data?.id === viewId ? detail.data : undefined
  const header = order ?? (row?.id === viewId ? row : undefined)
  return (
    <FormSheet
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose()
      }}
      title={header?.order_number ?? "Purchase order"}
      headerLayout="record"
      titleLeading={
        <IconTile size="sm">
          <HugeiconsIcon icon={Task01Icon} aria-hidden="true" />
        </IconTile>
      }
      description={header?.supplier_name}
      headerRow={
        order ? (
          <OrderActionChips
            order={order}
            onEdit={onEdit}
            onReceive={onReceive}
          />
        ) : undefined
      }
      headerActions={
        <>
          {sheetLayout.showMenu ? (
            <SheetLayoutMenu
              layout={sheetLayout.layout}
              onLayoutChange={sheetLayout.setLayout}
            />
          ) : null}
          <SheetMoreMenu label="More order actions">
            <DropdownMenuGroup>
              <DropdownMenuItem render={<Link to="/purchases" />}>
                View purchases
              </DropdownMenuItem>
              {order ? (
                <DropdownMenuItem
                  render={
                    <Link
                      to="/suppliers"
                      search={{ supplier: order.supplier_id }}
                    />
                  }
                >
                  Open supplier
                </DropdownMenuItem>
              ) : null}
            </DropdownMenuGroup>
            {order && onCancel && canCancelOrder(order) ? (
              <>
                <DropdownMenuSeparator />
                <DropdownMenuGroup>
                  <DropdownMenuItem
                    variant="destructive"
                    disabled={cancelPending}
                    onClick={() => onCancel(order)}
                  >
                    {order.status === "draft"
                      ? "Discard draft"
                      : "Cancel order"}
                  </DropdownMenuItem>
                </DropdownMenuGroup>
              </>
            ) : null}
          </SheetMoreMenu>
        </>
      }
      size={fullPage ? "full" : "profile"}
      contentSizing="fill"
      mobileDrawerSize="tall"
      mobileClosePlacement="header"
      footer={null}
    >
      {viewId ? (
        <QueryGate
          isPending={!order && detail.isPending}
          error={order ? null : detail.error}
          onRetry={() => void detail.refetch()}
          isRetrying={detail.isFetching}
          errorTitle="Could not load order details"
        >
          {order ? (
            <div className="flex min-w-0 flex-col gap-4">
              {cancelError ? (
                <ErrorAlert
                  error={cancelError}
                  title="Could not cancel purchase order"
                  recovery="Reload the order before trying again if someone else changed it. Orders with saved receipts cannot be cancelled."
                />
              ) : null}
              {labels}
              <SheetBody key={order.id} order={order} fullPage={fullPage} />
            </div>
          ) : null}
        </QueryGate>
      ) : null}
    </FormSheet>
  )
}

/**
 * The header's second row: Receive (a confirmed order with items still to
 * come) and Edit (a draft). An action the order cannot take leaves its chip
 * out.
 */
function OrderActionChips({
  order,
  onEdit,
  onReceive,
}: {
  order: PurchaseOrder
  onEdit?: (order: PurchaseOrder) => void
  onReceive?: (order: PurchaseOrder) => void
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
    }
  }
  return (
    <RecordActionChips
      label="Purchase order actions"
      actions={ORDER_ACTIONS}
      defaults={DEFAULT_ORDER_ACTIONS}
      storageKey={ACTIONS_STORAGE_KEY}
      words={ACTION_PICKER_WORDS}
      chip={chip}
    />
  )
}

function SheetBody({
  order,
  fullPage,
}: {
  order: PurchaseOrder
  fullPage: boolean
}) {
  const [section, setSection] = useState<OrderSection>("details")
  // Details sit in the left column on the full page, so its tabs start at
  // Items.
  const shownSection: OrderSection =
    fullPage && section === "details" ? "items" : section
  const details = <OrderDetails order={order} />
  const tabs = (
    <Tabs
      value={shownSection}
      onValueChange={(value) => setSection(value as OrderSection)}
      className="min-w-0"
    >
      <TabsList variant="bar" aria-label="Purchase order sections">
        {fullPage ? null : (
          <TabsTrigger value="details">
            <HugeiconsIcon icon={InformationCircleIcon} aria-hidden="true" />
            Details
          </TabsTrigger>
        )}
        <TabsTrigger value="items">
          <HugeiconsIcon icon={LeftToRightListBulletIcon} aria-hidden="true" />
          Items
        </TabsTrigger>
        <TabsTrigger value="history">
          <HugeiconsIcon icon={Activity01Icon} aria-hidden="true" />
          History
        </TabsTrigger>
      </TabsList>
      {fullPage ? null : (
        <TabsContent value="details" className="mt-2">
          {details}
        </TabsContent>
      )}
      <TabsContent value="items" className="mt-2">
        <OrderLines order={order} />
      </TabsContent>
      <TabsContent value="history" className="mt-2">
        <OrderHistory order={order} />
      </TabsContent>
    </Tabs>
  )
  return fullPage ? (
    <RecordProfileColumns details={details}>{tabs}</RecordProfileColumns>
  ) : (
    tabs
  )
}

/** Who the order is with, where it stands and what has arrived so far. */
function OrderDetails({ order }: { order: PurchaseOrder }) {
  return (
    <RecordSections>
      <RecordSection title="Order">
        <RecordRow icon={DeliveryTruck01Icon} label="Supplier">
          <Link
            to="/suppliers"
            search={{ supplier: order.supplier_id }}
            className="truncate underline-offset-4 hover:underline"
          >
            {order.supplier_name}
          </Link>
        </RecordRow>
        <RecordRow icon={UserCircleIcon} label="Status">
          <StatusDot tone={orderStatusTone(order.status)}>
            {orderStatusLabel(order.status)}
          </StatusDot>
        </RecordRow>
        {order.status === "confirmed" || order.receipts.length > 0 ? (
          <RecordRow icon={PackageReceive01Icon} label="Receiving">
            <StatusDot tone={receivingTone(order.receipt_status)}>
              {receivingLabel(order.receipt_status)}
            </StatusDot>
          </RecordRow>
        ) : null}
        <RecordRow icon={Tag01Icon} label="Reference">
          {order.supplier_reference.trim() ? (
            order.supplier_reference
          ) : (
            <NotAdded />
          )}
        </RecordRow>
        <RecordRow icon={Money03Icon} label="Total">
          <MoneyText value={order.total} />
        </RecordRow>
        <RecordRow icon={Note01Icon} label="Notes">
          {order.memo.trim() ? order.memo : <NotAdded />}
        </RecordRow>
        <RecordRow icon={Calendar03Icon} label="Created on">
          {formatPostedOn(order.created_at)}
        </RecordRow>
        {order.confirmed_at ? (
          <RecordRow icon={Calendar03Icon} label="Confirmed on">
            {formatPostedOn(order.confirmed_at)}
          </RecordRow>
        ) : null}
        {order.cancelled_at ? (
          <RecordRow icon={Calendar03Icon} label="Cancelled on">
            {formatPostedOn(order.cancelled_at)}
          </RecordRow>
        ) : null}
      </RecordSection>
      <RecordSection title="Saved receipts">
        {order.receipts.length > 0 ? (
          order.receipts.map((receipt) => (
            <RecordRow
              key={receipt.id}
              icon={ShoppingBag01Icon}
              label={formatPostedOn(receipt.posted_at)}
            >
              <span className="flex min-w-0 flex-1 items-center justify-between gap-2">
                <Link
                  to="/documents/$documentId"
                  params={{ documentId: receipt.document_id }}
                  className="truncate underline underline-offset-4"
                >
                  {receipt.document_number}
                </Link>
                <MoneyText value={receipt.total} />
              </span>
            </RecordRow>
          ))
        ) : (
          <RecordRow icon={ShoppingBag01Icon} label="Received">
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

/** Each line: ordered, received and still to come, with the order total. */
function OrderLines({ order }: { order: PurchaseOrder }) {
  const unit = (symbol: string | null | undefined) =>
    symbol ? ` ${symbol}` : ""
  return (
    <RecordsTable
      density="register"
      dividers={false}
      rows={order.lines}
      caption="Order lines"
      emptyTitle="No lines"
      emptyDescription="This order has no lines."
      columnFit
      columns={[
        {
          id: "item",
          header: "Item",
          cell: (line) => (
            <span className="flex min-w-0 flex-col">
              <bdi className="truncate">
                {line.product_name} · {line.variant_name}
              </bdi>
              <span className="truncate text-xs text-muted-foreground">
                {line.sku}
              </span>
            </span>
          ),
        },
        {
          id: "ordered",
          header: "Ordered",
          numeric: true,
          hideOnMobile: true,
          cell: (line) =>
            `${displayQuantity(line.quantity)}${unit(line.base_unit_symbol)}`,
        },
        {
          id: "received",
          header: "Received",
          numeric: true,
          hideOnMobile: true,
          cell: (line) =>
            `${displayQuantity(line.received_quantity)}${unit(line.base_unit_symbol)}`,
        },
        {
          id: "remaining",
          header: "Still to come",
          numeric: true,
          cell: (line) =>
            `${displayQuantity(line.remaining_quantity)}${unit(line.base_unit_symbol)}`,
        },
        {
          id: "cost",
          header: "Unit cost",
          numeric: true,
          hideOnMobile: true,
          cell: (line) => <MoneyText value={line.unit_cost} />,
        },
      ]}
      footer={
        <span>
          Order total <MoneyText value={order.total} />
        </span>
      }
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
          <StatusDot tone="primary">{event.label}</StatusDot>
          <span className="text-xs text-muted-foreground">
            {formatQatar(event.at)} · {event.description}
          </span>
          {"documentId" in event && event.documentId ? (
            <Link
              to="/documents/$documentId"
              params={{ documentId: event.documentId }}
              className="text-xs text-primary underline underline-offset-4"
            >
              View purchase
            </Link>
          ) : null}
        </li>
      ))}
    </ol>
  )
}
