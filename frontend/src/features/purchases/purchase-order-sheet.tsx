import { useState, type ReactNode } from "react"
import { useQuery } from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"
import { HugeiconsIcon } from "@hugeicons/react"
import {
  Activity01Icon,
  Building03Icon,
  Cancel01Icon,
  InformationCircleIcon,
  LeftToRightListBulletIcon,
  PackageReceive01Icon,
  PencilEdit02Icon,
  ShoppingBag01Icon,
  Task01Icon,
} from "@hugeicons/core-free-icons"

import { FormSheet } from "@/components/form-sheet"
import { IconTile } from "@/components/icon-tile"
import { MoneyText } from "@/components/money-text"
import { ErrorAlert, QueryGate } from "@/components/query-state"
import {
  RecordPage,
  RecordPageDetails,
  RecordPageIdentity,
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
  SheetLayoutMenu,
  SheetMoreMenu,
  ShowOnCalendarItem,
} from "@/components/record-sheet-parts"
import {
  ACTION_PICKER_WORDS,
  type SheetLayoutChoice,
  useRecordAddMode,
} from "@/components/record-sheet-model"
import { RecordsTable } from "@/components/records-table"
import { StatusDot } from "@/components/register-cells"
import { type RegisterViewDefinition } from "@/components/register-view-tabs"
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
import {
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuSeparator,
} from "@/components/ui/dropdown-menu"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { fetchPurchaseOrder } from "@/lib/api"
import { displayQuantity } from "@/lib/money"
import { formatPostedOn } from "@/lib/posted-on"
import { formatShop, shopDay } from "@/lib/qatar"
import { keys } from "@/lib/query-keys"
import type { PurchaseOrder, PurchaseOrderSummary } from "@/lib/types"

import { orderStatusLabel, receivingLabel } from "./purchase-order-search"
import { statusTone } from "@/lib/status-tones"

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

/**
 * A purchase order over the register (`order=<id>`), laid out like the
 * customer sheet: the order number and supplier in the header, Receive and
 * Edit as one-tap actions, then Details, Items and History. Cancelling or
 * discarding sits in More. Receiving and editing open their own task
 * sheets. With `presentation="page"` (the viewer chose Full page) the order
 * fills the page in place of the register: chips and details on the left,
 * Items and History on the right.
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
  sheetLayout,
  presentation = "drawer",
  onBack,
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
  /** The viewer's Drawer or Full page choice, held by the workspace. */
  sheetLayout: SheetLayoutChoice
  presentation?: "drawer" | "page"
  /** The full page's Back; closes the order when left out. */
  onBack?: () => void
}) {
  const page = presentation === "page"
  // A closing sheet keeps the order it showed until it has slid away.
  const { open, viewId } = useRecordAddMode({ recordId: orderId })
  const detail = useQuery({
    queryKey: keys.purchaseOrder(viewId ?? ""),
    queryFn: () => fetchPurchaseOrder(viewId ?? ""),
    enabled: Boolean(viewId),
  })
  const order = detail.data?.id === viewId ? detail.data : undefined
  const [confirmingCancel, setConfirmingCancel] = useState(false)
  const header = order ?? (row?.id === viewId ? row : undefined)
  const title = header?.order_number ?? "Purchase order"

  const chips = (rows: boolean) =>
    order ? (
      <OrderActionChips
        order={order}
        onEdit={onEdit}
        onReceive={onReceive}
        rows={rows}
      />
    ) : undefined
  const discarding = order?.status === "draft"
  const cancelConfirm =
    order && onCancel ? (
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
    ) : null
  const headerActions = (
    <>
      {sheetLayout.showMenu ? (
        <SheetLayoutMenu
          layout={page ? "page" : "drawer"}
          onLayoutChange={sheetLayout.setLayout}
        />
      ) : null}
      <SheetMoreMenu label="More order actions">
        <DropdownMenuGroup>
          <DropdownMenuItem render={<Link to="/purchases" />}>
            <HugeiconsIcon icon={ShoppingBag01Icon} aria-hidden="true" />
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
              <HugeiconsIcon icon={Building03Icon} aria-hidden="true" />
              Open supplier
            </DropdownMenuItem>
          ) : null}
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
                {order.status === "draft" ? "Discard draft" : "Cancel order"}
              </DropdownMenuItem>
            </DropdownMenuGroup>
          </>
        ) : null}
      </SheetMoreMenu>
      {cancelConfirm}
    </>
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
  const loading = viewId ? (
    <QueryGate
      isPending={!order && detail.isPending}
      error={order ? null : detail.error}
      onRetry={() => void detail.refetch()}
      isRetrying={detail.isFetching}
      errorTitle="Could not load order details"
    >
      {null}
    </QueryGate>
  ) : null

  if (page)
    return (
      <RecordPage
        label="Purchase order"
        onBack={onBack ?? onClose}
        headerActions={headerActions}
        aside={
          order ? (
            <OrderSections key={order.id} layout="page" order={order} />
          ) : undefined
        }
      >
        <RecordPageIdentity
          leading={
            <IconTile size="hero">
              <HugeiconsIcon icon={Task01Icon} aria-hidden="true" />
            </IconTile>
          }
          title={title}
          description={header?.supplier_name}
        >
          {chips(true)}
        </RecordPageIdentity>
        <RecordPageDetails>
          {order ? (
            <>
              {alerts}
              <OrderDetails order={order} />
            </>
          ) : (
            loading
          )}
        </RecordPageDetails>
      </RecordPage>
    )

  return (
    <FormSheet
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose()
      }}
      title={title}
      headerLayout="record"
      titleLeading={
        <IconTile size="sm">
          <HugeiconsIcon icon={Task01Icon} aria-hidden="true" />
        </IconTile>
      }
      description={header?.supplier_name}
      descriptionFit="yield"
      headerRow={chips(false)}
      headerActions={headerActions}
      size="profile"
      contentSizing="fill"
      mobileDrawerSize="tall"
      mobileClosePlacement="header"
      footer={null}
    >
      {order ? (
        <div className="flex min-w-0 flex-col gap-4">
          {alerts}
          <OrderSections key={order.id} layout="sheet" order={order} />
        </div>
      ) : (
        loading
      )}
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
  rows,
}: {
  order: PurchaseOrder
  onEdit?: (order: PurchaseOrder) => void
  onReceive?: (order: PurchaseOrder) => void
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
 * The order's tabs: Details, Items and History in the drawer; Items and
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

/** Who the order is with, where it stands and what has arrived so far. */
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
        <RecordRow label="Status">
          <StatusDot tone={statusTone("order", order.status)}>
            {orderStatusLabel(order.status)}
          </StatusDot>
        </RecordRow>
        {order.status === "confirmed" || order.receipts.length > 0 ? (
          <RecordRow label="Receiving">
            <StatusDot tone={statusTone("receiving", order.receipt_status)}>
              {receivingLabel(order.receipt_status)}
            </StatusDot>
          </RecordRow>
        ) : null}
        <RecordRow label="Reference">
          {order.supplier_reference.trim() ? (
            order.supplier_reference
          ) : (
            <NotAdded />
          )}
        </RecordRow>
        <RecordRow label="Total">
          <MoneyText value={order.total} />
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

/** Each line: ordered, received and still to come, with the order total. */
function OrderLines({ order }: { order: PurchaseOrder }) {
  const unit = (symbol: string | null | undefined) =>
    symbol ? ` ${symbol}` : ""
  return (
    <RecordsTable
      fit={false}
      density="register"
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
          <StatusDot tone="primary">{event.label}</StatusDot>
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
