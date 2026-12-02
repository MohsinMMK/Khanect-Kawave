import { useState, type ReactNode } from "react"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { HugeiconsIcon } from "@hugeicons/react"
import {
  Calendar03Icon,
  CheckmarkCircle02Icon,
  ChefHatIcon,
  LeftToRightListBulletIcon,
  Money03Icon,
  Location01Icon,
  Settings02Icon,
  ShoppingCart01Icon,
  UserGroupIcon,
  UserIcon,
} from "@hugeicons/core-free-icons"

import {
  DatabaseReadCell,
  DatabaseSelectCell,
} from "@/components/database/database-cells"
import { DatabaseInlineTable } from "@/components/database/database-inline-table"
import type {
  DatabaseColumn,
  DatabaseOption,
} from "@/components/database/database-model"
import { databaseTone } from "@/components/database/database-status"
import { IconTile } from "@/components/icon-tile"
import { LoadMoreRecords } from "@/components/load-more-records"
import { MoneyText } from "@/components/money-text"
import { ErrorAlert } from "@/components/query-state"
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
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { discardPosHeldCart, fetchDiningTables } from "@/lib/api"
import { formatCount } from "@/lib/money"
import { formatShopPostedOn } from "@/lib/posted-on"
import { keys } from "@/lib/query-keys"
import { STALE } from "@/lib/query-policy"
import type {
  DiningTable,
  HeldKitchenStatus,
  OrderType,
  PosHeldCartSummary,
} from "@/lib/types"
import { useBusinessMutation } from "@/lib/use-business-mutation"

import { tableTitle } from "./kitchen-note"
import { useHeldCartPages } from "./use-held-cart-pages"

type Cart = PosHeldCartSummary

/** Where this browser keeps the held sales table's columns. */
const HELD_SALES_STORAGE_KEY = "kawave.held-sales.views.v1"
/** Table service shops see open orders with other columns, kept apart. */
const HELD_ORDERS_STORAGE_KEY = "kawave.held-orders.views.v1"

const heldCartId = (cart: Cart) => cart.id
const heldCartName = (cart: Cart) => cart.party_name ?? "Walk-in customer"
/** An open order is known by its number and table, then its customer. */
const heldOrderName = (cart: Cart) =>
  [
    cart.order_number ? `#${cart.order_number}` : "",
    cart.table_label ? tableTitle(cart.table_label) : heldCartName(cart),
  ]
    .filter(Boolean)
    .join(" · ")

/** Where the order is in the kitchen: sent, ready to serve or served. */
const KITCHEN_STATUS: readonly (DatabaseOption & {
  value: HeldKitchenStatus
})[] = [
  { value: "sent", label: "In the kitchen", tone: databaseTone("warning") },
  { value: "ready", label: "Ready", tone: databaseTone("success") },
  { value: "served", label: "Served", tone: databaseTone("muted") },
]

/**
 * Open orders in table plan order (Settings › Tables): by area as the plan
 * lists them, then by table; orders for a table not on the plan, and
 * takeaway orders, follow in the order they came.
 */
function inPlanOrder(carts: readonly Cart[], plan: readonly DiningTable[]) {
  const position = new Map(
    plan.map((table, index) => [table.label.toLowerCase(), index])
  )
  const areaRank = new Map<string, number>()
  for (const table of plan) {
    const area = table.area ?? ""
    if (!areaRank.has(area)) areaRank.set(area, areaRank.size)
  }
  const rank = (cart: Cart) => {
    const index = cart.table_label
      ? position.get(cart.table_label.trim().toLowerCase())
      : undefined
    if (index === undefined) return [Number.MAX_SAFE_INTEGER, 0] as const
    return [areaRank.get(plan[index]!.area ?? "") ?? 0, index] as const
  }
  return carts
    .map((cart, order) => ({ cart, order, rank: rank(cart) }))
    .sort(
      (a, b) =>
        a.rank[0] - b.rank[0] || a.rank[1] - b.rank[1] || a.order - b.order
    )
    .map(({ cart }) => cart)
}

const ORDER_TYPE_OPTIONS: readonly (DatabaseOption & { value: OrderType })[] = [
  { value: "dine_in", label: "Dine in", tone: databaseTone("primary") },
  { value: "takeaway", label: "Takeaway", tone: databaseTone("muted") },
  { value: "delivery", label: "Delivery", tone: databaseTone("muted") },
]

/** The sale on screen came from this held sale; discarding it clears it. */
const HELD_STATUS: readonly DatabaseOption[] = [
  { value: "active", label: "On screen", tone: databaseTone("primary") },
  { value: "held", label: "Held", tone: databaseTone("muted") },
]

/**
 * The held sales table's columns on the shared database: the customer
 * first and the row's Resume and Discard beside it, so they stay in reach
 * on a narrow till without scrolling sideways; then whether the sale is on
 * screen, its size, its estimated subtotal, who held it (books roles see
 * everyone's) and when. Every cell only shows.
 */
function heldColumns({
  booksRole,
  activeId,
  actions,
  tables,
  areaOf,
}: {
  booksRole: boolean
  activeId: string | undefined
  actions: (cart: Cart) => ReactNode
  tables: boolean
  /** The plan's area for an order's table ("" when it has none). */
  areaOf: (cart: Cart) => string
}): DatabaseColumn<Cart>[] {
  const nameOf = tables ? heldOrderName : heldCartName
  const statusOf = (cart: Cart) => (cart.id === activeId ? "active" : "held")
  const linesOf = (cart: Cart) =>
    `${cart.line_count} ${cart.line_count === 1 ? "line" : "lines"}`
  return [
    {
      id: "customer",
      label: tables ? "Order" : "Customer",
      icon: ShoppingCart01Icon,
      width: 240,
      title: true,
      type: "text",
      value: nameOf,
      cell: (cart, wrapped) => (
        <span className="flex min-w-0 flex-1 items-center gap-2 ps-2">
          <IconTile size="sm">
            <HugeiconsIcon icon={ShoppingCart01Icon} aria-hidden="true" />
          </IconTile>
          <DatabaseReadCell wrapped={wrapped}>
            <bdi
              className="min-w-0 truncate"
              title={cart.party_name ?? undefined}
            >
              {nameOf(cart)}
            </bdi>
          </DatabaseReadCell>
        </span>
      ),
    },
    {
      id: "actions",
      label: "Actions",
      icon: Settings02Icon,
      width: 190,
      noRules: true,
      value: () => null,
      cell: (cart) => <DatabaseReadCell>{actions(cart)}</DatabaseReadCell>,
    },
    ...(tables
      ? [
          {
            id: "kitchen",
            label: "Kitchen",
            icon: ChefHatIcon,
            width: 150,
            type: "status",
            options: KITCHEN_STATUS,
            value: (cart: Cart) => cart.kitchen_status,
            cell: (cart: Cart, wrapped: boolean) =>
              cart.kitchen_status ? (
                <DatabaseSelectCell
                  readOnly
                  value={cart.kitchen_status}
                  label="Kitchen"
                  options={KITCHEN_STATUS}
                  wrapped={wrapped}
                />
              ) : (
                <DatabaseReadCell wrapped={wrapped}>—</DatabaseReadCell>
              ),
          } satisfies DatabaseColumn<Cart>,
          {
            id: "area",
            label: "Area",
            icon: Location01Icon,
            width: 140,
            type: "text",
            value: (cart: Cart) => areaOf(cart) || null,
            cell: (cart: Cart, wrapped: boolean) => (
              <DatabaseReadCell wrapped={wrapped}>
                <bdi className="truncate">{areaOf(cart) || "—"}</bdi>
              </DatabaseReadCell>
            ),
          } satisfies DatabaseColumn<Cart>,
          {
            id: "guests",
            label: "Guests",
            icon: UserGroupIcon,
            width: 100,
            type: "quantity",
            numeric: true,
            value: (cart: Cart) => cart.guests,
            cell: (cart: Cart) => (
              <DatabaseReadCell numeric>{cart.guests ?? "—"}</DatabaseReadCell>
            ),
          } satisfies DatabaseColumn<Cart>,
          {
            id: "orderType",
            label: "Order type",
            icon: ChefHatIcon,
            width: 140,
            type: "status",
            options: ORDER_TYPE_OPTIONS,
            value: (cart: Cart) => cart.order_type,
            cell: (cart: Cart, wrapped: boolean) =>
              cart.order_type ? (
                <DatabaseSelectCell
                  readOnly
                  value={cart.order_type}
                  label="Order type"
                  options={ORDER_TYPE_OPTIONS}
                  wrapped={wrapped}
                />
              ) : (
                <DatabaseReadCell wrapped={wrapped}>—</DatabaseReadCell>
              ),
          } satisfies DatabaseColumn<Cart>,
        ]
      : []),
    {
      id: "status",
      label: "Status",
      icon: CheckmarkCircle02Icon,
      width: 130,
      type: "status",
      options: HELD_STATUS,
      value: statusOf,
      cell: (cart, wrapped) => (
        <DatabaseSelectCell
          readOnly
          value={statusOf(cart)}
          label="Status"
          options={HELD_STATUS}
          wrapped={wrapped}
        />
      ),
    },
    {
      id: "lines",
      label: "Lines",
      icon: LeftToRightListBulletIcon,
      width: 100,
      type: "quantity",
      numeric: true,
      value: (cart) => cart.line_count,
      cell: (cart) => (
        <DatabaseReadCell numeric>{linesOf(cart)}</DatabaseReadCell>
      ),
    },
    {
      id: "subtotal",
      label: "Estimated subtotal",
      icon: Money03Icon,
      width: 160,
      type: "money",
      numeric: true,
      money: true,
      value: (cart) =>
        cart.estimated_gross ? Number(cart.estimated_gross) : null,
      cell: (cart) => (
        <DatabaseReadCell numeric>
          {cart.estimated_gross ? (
            <MoneyText value={cart.estimated_gross} />
          ) : (
            "Unavailable"
          )}
        </DatabaseReadCell>
      ),
    },
    ...(booksRole
      ? [
          {
            id: "heldBy",
            label: "Held by",
            icon: UserIcon,
            width: 160,
            type: "text",
            value: (cart: Cart) => cart.created_by_name,
            cell: (cart: Cart, wrapped: boolean) => (
              <DatabaseReadCell wrapped={wrapped}>
                <bdi className="truncate">{cart.created_by_name}</bdi>
              </DatabaseReadCell>
            ),
          } satisfies DatabaseColumn<Cart>,
        ]
      : []),
    {
      id: "heldOn",
      label: "Held on",
      icon: Calendar03Icon,
      width: 170,
      type: "date",
      value: (cart) => cart.created_at,
      cell: (cart) => (
        <DatabaseReadCell>
          <time dateTime={cart.created_at}>
            {formatShopPostedOn(cart.created_at)}
          </time>
        </DatabaseReadCell>
      ),
    },
  ]
}

export function HeldCartsList({
  booksRole,
  locked,
  isLocked,
  activeId,
  activeVersion,
  onResume,
  onDiscarded,
  tables = false,
}: {
  booksRole: boolean
  locked: boolean
  isLocked: () => boolean
  activeId?: string
  /** The open cart's newest acknowledged version (after a CAS save). */
  activeVersion?: number
  onResume: (id: string) => void
  onDiscarded?: (id: string) => void
  /** Table service: rows are open orders named by their table. */
  tables?: boolean
}) {
  const pages = useHeldCartPages(true)
  const queryClient = useQueryClient()
  const [discard, setDiscard] = useState<Cart | null>(null)
  const deletion = useBusinessMutation({
    mutationFn: (cart: Cart) =>
      discardPosHeldCart(
        cart.id,
        cart.id === activeId && activeVersion !== undefined
          ? activeVersion
          : cart.version
      ),
    onSuccess: async (_result, cart) => {
      setDiscard(null)
      onDiscarded?.(cart.id)
      await queryClient.invalidateQueries({ queryKey: keys.posHeldCarts })
    },
  })
  // Table service: the plan orders the rows by area and gives each its area.
  const plan = useQuery({
    queryKey: keys.diningTables,
    queryFn: fetchDiningTables,
    staleTime: STALE.reference,
    enabled: tables,
  })
  const areas = new Map(
    (plan.data ?? []).map((table) => [
      table.label.toLowerCase(),
      table.area ?? "",
    ])
  )
  const areaOf = (cart: Cart) =>
    cart.table_label
      ? (areas.get(cart.table_label.trim().toLowerCase()) ?? "")
      : ""
  const loaded = pages.data?.pages.flatMap((page) => page.items) ?? []
  const items = tables ? inPlanOrder(loaded, plan.data ?? []) : loaded
  // A failed Load more keeps the held sales already shown on screen.
  const loadFailed = pages.isError && !pages.isFetchNextPageError
  const actionsLocked = locked || deletion.isPending
  const columns = heldColumns({
    booksRole,
    activeId,
    tables,
    areaOf,
    actions: (cart) => (
      <span className="flex items-center gap-2">
        <Button
          type="button"
          size="sm"
          disabled={actionsLocked}
          onClick={() => {
            if (!isLocked()) onResume(cart.id)
          }}
        >
          Resume
        </Button>
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={actionsLocked}
          onClick={() => {
            if (!isLocked()) {
              deletion.reset()
              setDiscard(cart)
            }
          }}
        >
          Discard
        </Button>
      </span>
    ),
  })
  return (
    <section
      className="flex min-w-0 flex-col gap-4"
      aria-label={tables ? "Open orders" : "Held sales"}
    >
      <p className="text-sm text-muted-foreground">
        {tables
          ? booksRole
            ? "Everyone’s open orders"
            : "Your open orders"
          : booksRole
            ? "Everyone’s held sales"
            : "Your held sales"}
      </p>
      {pages.isPending ? (
        <div className="flex flex-col gap-3">
          <Skeleton className="h-20 w-full" />
          <Skeleton className="h-20 w-full" />
        </div>
      ) : null}
      {loadFailed ? (
        <>
          <ErrorAlert error={pages.error} />
          <Button variant="outline" onClick={() => void pages.refetch()}>
            Reload held sales
          </Button>
        </>
      ) : null}
      {!pages.isPending && !loadFailed ? (
        <DatabaseInlineTable
          label={tables ? "Open orders" : "Held sales"}
          storageKey={tables ? HELD_ORDERS_STORAGE_KEY : HELD_SALES_STORAGE_KEY}
          columns={columns}
          rows={items}
          rowId={heldCartId}
          rowLabel={tables ? heldOrderName : heldCartName}
          empty={
            tables
              ? "No open orders. Send an order to the kitchen to keep it here until it is paid."
              : "No held sales yet. Hold a sale to save it here and come back to it later."
          }
          footer={heldTotal(items.length, Boolean(pages.hasNextPage))}
          stackOnPhones
        />
      ) : null}
      <LoadMoreRecords
        hasMore={Boolean(pages.hasNextPage)}
        pending={pages.isFetchingNextPage}
        label="Load more held sales"
        pendingLabel="Loading held sales…"
        onLoad={() => void pages.fetchNextPage()}
      />
      {pages.isFetchNextPageError ? (
        <p role="alert" className="text-sm text-destructive">
          More held sales could not be loaded. Use Load more held sales to
          retry.
        </p>
      ) : null}
      <AlertDialog
        open={discard !== null}
        onOpenChange={(next) => {
          if (!next && !deletion.isPending) setDiscard(null)
        }}
      >
        <AlertDialogContent size="sm">
          <AlertDialogHeader>
            <AlertDialogTitle>Discard this held sale?</AlertDialogTitle>
            <AlertDialogDescription>
              It will no longer appear under Held sales. Nothing is sold or
              charged.{" "}
              {discard?.id === activeId
                ? "This also clears the sale on screen."
                : ""}
            </AlertDialogDescription>
          </AlertDialogHeader>
          {deletion.error ? (
            <>
              <ErrorAlert error={deletion.error} />
              <Button
                variant="outline"
                disabled={deletion.isPending}
                onClick={() => {
                  setDiscard(null)
                  void pages.refetch()
                }}
              >
                Reload held sales
              </Button>
            </>
          ) : null}
          <AlertDialogFooter>
            <AlertDialogCancel disabled={deletion.isPending}>
              Keep held sale
            </AlertDialogCancel>
            <AlertDialogAction
              disabled={locked || deletion.isPending}
              onClick={(event) => {
                event.preventDefault()
                if (discard && !isLocked()) deletion.mutate(discard)
              }}
            >
              {deletion.isPending ? "Discarding…" : "Discard held sale"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  )
}

/** The table's total line; more pages make the count a lower bound. */
function heldTotal(count: number, more: boolean) {
  const shown = `${formatCount(count)}${more ? "+" : ""}`
  return `Total: ${shown} held ${count === 1 && !more ? "sale" : "sales"}`
}
