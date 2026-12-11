import { useEffect, useState, type ReactNode } from "react"
import {
  ArrowDataTransferHorizontalIcon,
  Restaurant01Icon,
} from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import { useQuery } from "@tanstack/react-query"
import { useNavigate } from "@tanstack/react-router"

import { CompactEmpty } from "@/components/compact-empty"
import { DatabaseStatusChip } from "@/components/database/database-cells"
import { MoneyText } from "@/components/money-text"
import { ErrorAlert, QueryGate } from "@/components/query-state"
import { Button } from "@/components/ui/button"
import {
  DatabaseBody,
  DatabaseCardButton,
  DatabaseCardFrame,
  DatabaseCardGrid,
  DatabaseLane,
} from "@/components/ui/database"
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { WorkspaceToolbar } from "@/components/workspace-toolbar"
import { useNow } from "@/features/console/use-now"
import { HeldCartsList } from "@/features/sell/held-carts-list"
import { heldCartName, heldOrderName } from "@/features/sell/table-plan"
import { useHeldCartPages } from "@/features/sell/use-held-cart-pages"
import { useIsMobile } from "@/hooks/use-mobile"
import { fetchDiningTables } from "@/lib/api"
import { useShop } from "@/lib/business-type"
import { keys } from "@/lib/query-keys"
import { STALE } from "@/lib/query-policy"
import type { PosHeldCartSummary } from "@/lib/types"
import { waited } from "@/lib/waited"

import { MoveItemsSheet } from "./move-items-sheet"
import { floorPlan, ORDER_STAGES, orderStage } from "./tables-model"
import type { TableView } from "./table-views"

type Order = PosHeldCartSummary

const VIEW_LABELS: Readonly<Record<TableView, string>> = {
  floor: "Floor",
  board: "Board",
  list: "List",
}

/**
 * The Tables page (table service): every open order, as the floor, by where
 * it stands, or as a list. A free table starts an order in Sell and an order
 * opens there; its items can move to another order or a new one.
 */
export function TablesScreen({
  view,
  onViewChange,
}: {
  view: TableView
  onViewChange: (view: TableView) => void
}) {
  const { features, pending } = useShop()
  const on = features.table_service
  const isMobile = useIsMobile()
  const navigate = useNavigate()
  const pages = useHeldCartPages(on)
  const plan = useQuery({
    queryKey: keys.diningTables,
    queryFn: fetchDiningTables,
    staleTime: STALE.reference,
    enabled: on,
  })
  const [moving, setMoving] = useState<Order | null>(null)
  // The floor is only true with every open order on it.
  const { hasNextPage, isFetchingNextPage, isError, fetchNextPage } = pages
  useEffect(() => {
    if (hasNextPage && !isFetchingNextPage && !isError) void fetchNextPage()
  }, [hasNextPage, isFetchingNextPage, isError, fetchNextPage])

  const orders = pages.data?.pages.flatMap((page) => page.items) ?? []
  const open = (order: string) =>
    void navigate({ to: "/sell", search: { order } })
  const views = (
    <TabsList variant={isMobile ? "scroll" : "toolbar"} aria-label="View">
      {Object.entries(VIEW_LABELS).map(([value, label]) => (
        <TabsTrigger key={value} value={value}>
          {label}
        </TabsTrigger>
      ))}
    </TabsList>
  )
  return (
    <Tabs
      value={view}
      onValueChange={(value) => onViewChange(value as TableView)}
      className="min-w-0"
    >
      <WorkspaceToolbar
        titleBand
        title="Tables"
        titleIcon={Restaurant01Icon}
        view={isMobile && on ? views : undefined}
        actions={isMobile || !on ? undefined : views}
      />
      {!on && !pending ? (
        <CompactEmpty>
          This shop does not use tables. Turn on Tables and kitchen tickets in
          Settings › Features.
        </CompactEmpty>
      ) : (
        <QueryGate
          isPending={pages.isPending || plan.isPending}
          error={(pages.data ? null : pages.error) ?? plan.error}
          onRetry={() => {
            void pages.refetch()
            void plan.refetch()
          }}
          isRetrying={pages.isFetching || plan.isFetching}
          errorTitle="Could not load the open orders"
        >
          <DatabaseBody>
            <div className="flex flex-col gap-6">
              {isError && pages.data ? (
                <ErrorAlert error={pages.error} />
              ) : null}
              {view === "list" ? (
                <HeldCartsList
                  everyones
                  tables
                  locked={false}
                  isLocked={() => false}
                  onResume={open}
                />
              ) : view === "board" ? (
                <Board orders={orders} onOpen={open} onMove={setMoving} />
              ) : (
                <Floor
                  floor={floorPlan(plan.data ?? [], orders)}
                  onStart={(table) =>
                    void navigate({ to: "/sell", search: { table } })
                  }
                  onOpen={open}
                  onMove={setMoving}
                />
              )}
            </div>
          </DatabaseBody>
        </QueryGate>
      )}
      <MoveItemsSheet
        order={moving}
        orders={orders}
        onClose={() => setMoving(null)}
      />
    </Tabs>
  )
}

type OrderActions = {
  onOpen: (id: string) => void
  onMove: (order: Order) => void
}

function Floor({
  floor,
  onStart,
  ...actions
}: {
  floor: ReturnType<typeof floorPlan>
  onStart: (table: string) => void
} & OrderActions) {
  const { areas, elsewhere } = floor
  if (!areas.length && !elsewhere.length)
    return (
      <CompactEmpty>
        No tables yet. Add them in Settings › Tables, or start an order in Sell.
      </CompactEmpty>
    )
  return (
    <>
      {areas.map(({ area, tables }) => (
        <Area
          key={area}
          name={area || (areas.length > 1 ? "Other tables" : "Tables")}
        >
          {tables.map(({ table, orders }) => (
            <DatabaseCardFrame key={table.id} aria-label={table.label}>
              {orders.length ? (
                orders.map((order) => (
                  <OrderFace
                    key={order.id}
                    order={order}
                    name={[
                      table.label,
                      order.order_number ? `#${order.order_number}` : "",
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                    {...actions}
                  />
                ))
              ) : (
                <DatabaseCardButton onClick={() => onStart(table.label)}>
                  <TableLine label={table.label} seats={table.seats} />
                  <span className="text-xs text-muted-foreground">Free</span>
                </DatabaseCardButton>
              )}
            </DatabaseCardFrame>
          ))}
        </Area>
      ))}
      {elsewhere.length ? (
        <Area name="Takeaway, delivery and other orders">
          {elsewhere.map((order) => (
            <OrderCard key={order.id} order={order} {...actions} />
          ))}
        </Area>
      ) : null}
    </>
  )
}

function Area({ name, children }: { name: string; children: ReactNode }) {
  return (
    <section className="flex min-w-0 flex-col gap-2">
      <h2 className="text-xs font-medium text-muted-foreground">
        <bdi>{name}</bdi>
      </h2>
      <DatabaseCardGrid>{children}</DatabaseCardGrid>
    </section>
  )
}

function TableLine({ label, seats }: { label: string; seats: number | null }) {
  return (
    <span className="flex min-w-0 items-baseline gap-2">
      <bdi dir="auto" className="min-w-0 truncate text-sm font-medium">
        {label}
      </bdi>
      {seats ? (
        <span className="ms-auto shrink-0 text-xs text-muted-foreground">
          <bdi>{`${seats} ${seats === 1 ? "seat" : "seats"}`}</bdi>
        </span>
      ) : null}
    </span>
  )
}

function Board({
  orders,
  ...actions
}: { orders: readonly Order[] } & OrderActions) {
  return (
    <div
      role="group"
      aria-label="Open orders"
      className="flex flex-col gap-3 md:flex-row md:items-start"
    >
      {ORDER_STAGES.map((stage) => {
        const here = orders.filter((order) => orderStage(order) === stage.id)
        return (
          <DatabaseLane
            key={stage.id}
            aria-label={stage.label}
            className="w-full md:w-auto md:min-w-0 md:flex-1"
          >
            <header className="flex h-8 items-center gap-2 px-1 text-sm">
              <DatabaseStatusChip tone={stage.tone}>
                {stage.label}
              </DatabaseStatusChip>
              <span className="text-muted-foreground tabular-nums">
                {here.length}
              </span>
            </header>
            {here.length ? (
              here.map((order) => (
                <OrderCard
                  key={order.id}
                  order={order}
                  hideStage
                  {...actions}
                />
              ))
            ) : (
              <p className="px-1 pb-1 text-xs text-muted-foreground">
                {stage.empty}
              </p>
            )}
          </DatabaseLane>
        )
      })}
    </div>
  )
}

function OrderCard({
  order,
  hideStage,
  ...actions
}: { order: Order; hideStage?: boolean } & OrderActions) {
  const name = heldOrderName(order)
  return (
    <DatabaseCardFrame aria-label={name}>
      <OrderFace order={order} name={name} hideStage={hideStage} {...actions} />
    </DatabaseCardFrame>
  )
}

function OrderFace({
  order,
  name,
  hideStage = false,
  onOpen,
  onMove,
}: {
  order: Order
  name: string
  /** The board's lane already says where the order stands. */
  hideStage?: boolean
} & OrderActions) {
  const now = useNow(30_000)
  const stage = ORDER_STAGES.find(({ id }) => id === orderStage(order))!
  const facts = [
    order.guests
      ? `${order.guests} ${order.guests === 1 ? "guest" : "guests"}`
      : "",
    waited(order.created_at, now).text,
  ].filter(Boolean)
  return (
    <div className="relative min-w-0">
      <DatabaseCardButton onClick={() => onOpen(order.id)}>
        <span className="flex min-w-0 items-center gap-2 pe-6 text-sm">
          <bdi dir="auto" className="min-w-0 truncate font-medium">
            {name}
          </bdi>
          {hideStage ? null : (
            <DatabaseStatusChip tone={stage.tone}>
              {stage.label}
            </DatabaseStatusChip>
          )}
        </span>
        <span className="flex min-w-0 items-baseline gap-2 text-xs text-muted-foreground">
          <span className="min-w-0 truncate">
            {order.party_name && order.table_label ? (
              <>
                <bdi>{heldCartName(order)}</bdi>
                {" · "}
              </>
            ) : null}
            <bdi>{facts.join(" · ")}</bdi>
          </span>
          {order.estimated_gross ? (
            <span className="ms-auto shrink-0 text-foreground tabular-nums">
              <MoneyText value={order.estimated_gross} />
            </span>
          ) : null}
        </span>
      </DatabaseCardButton>
      <Button
        type="button"
        variant="ghost"
        size="icon-sm"
        className="absolute end-1 top-1"
        aria-label={`Move items from ${heldOrderName(order)}`}
        title="Move items"
        onClick={() => onMove(order)}
      >
        <HugeiconsIcon
          icon={ArrowDataTransferHorizontalIcon}
          aria-hidden="true"
        />
      </Button>
    </div>
  )
}
