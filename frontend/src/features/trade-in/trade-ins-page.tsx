import { useMemo, useState } from "react"
import { useQuery } from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"
import {
  CardExchange01Icon,
  SmartPhone01Icon,
  UserAdd01Icon,
} from "@hugeicons/core-free-icons"

import { DatabaseRegisterPage } from "@/components/database/database-register-page"
import type { DatabaseView } from "@/components/database/database-model"
import { passesServerRules } from "@/components/database/database-server-rules"
import { PartyCreateSheet } from "@/features/parties/party-create-sheet"
import {
  fetchTradeInRegister,
  type RegisterRecordStatus,
  type TradeInRegisterRow,
} from "@/lib/api-registers"
import { fetchParties } from "@/lib/api"
import { useAuth } from "@/lib/auth"
import { can } from "@/lib/permissions"
import { keys } from "@/lib/query-keys"
import { isBooksRole } from "@/lib/roles"
import type { TradeInView as SavedTradeIn } from "@/lib/types"
import { businessQueryKey } from "@/lib/session-runtime"

import {
  DEFAULT_TRADE_IN_VIEWS,
  TRADE_IN_VIEWS_STORAGE_KEY,
  tradeInColumns,
  tradeInFace,
  tradeInFilters,
  tradeInGroups,
  tradeInQueryOf,
  tradeInRowLabel,
  type TradeInQuery,
} from "./trade-in-database"
import { useShopCapabilities } from "@/lib/settings-query"
import type { TradeInsSearch } from "./trade-in-search"
import { TRADE_IN_LAYOUT_STORAGE_KEY, TradeInSheet } from "./trade-in-sheet"

const LANE_PAGE_SIZE = 25

function fetchTradeIns(
  query: TradeInQuery,
  offset: number,
  limit: number,
  signal?: AbortSignal
) {
  return fetchTradeInRegister(
    {
      status: query.status,
      date_from: query.from,
      date_to: query.to,
      search: query.search || undefined,
      sort: query.sort,
      offset,
      limit,
    },
    signal
  )
}

function tradeInKey(query: TradeInQuery, limit: number) {
  return businessQueryKey([
    "documents",
    "trade-in-register",
    JSON.stringify(query),
    limit,
  ])
}

const tradeInId = (row: TradeInRegisterRow) => row.id
const tradeInCancelled = (row: TradeInRegisterRow) => row.status === "cancelled"
const cancelledView = (view: DatabaseView) =>
  view.filters.status?.[0] === "cancelled"

// A view's own filters are the view; the search narrows it.
function tradeInsEmptyWords({
  searched,
  view,
}: {
  searched: boolean
  view: DatabaseView
}) {
  if (searched)
    return {
      title: "No matching trade-ins",
      description: "Try another number, customer, item or note.",
      filtered: true,
    }
  return {
    title: cancelledView(view) ? "No cancelled trade-ins" : "No trade-ins yet",
    filtered: false,
  }
}

/**
 * `/trade-ins`: every saved trade-in on the shared database page
 * (`DatabaseRegisterPage`). A saved trade-in is a posted purchase and sale,
 * so its cells only show. A row opens the trade-in in the side peek
 * (`trade=<id>`), or its full page in place of the register; New opens the
 * add form (`new=true`), which turns into the saved trade-in's peek.
 */
export function TradeInsPage({
  search,
  onSearchChange,
  onSearchPush,
  onCreate,
}: {
  search: TradeInsSearch
  onSearchChange: (patch: Partial<TradeInsSearch>) => void
  /** The same change as a new history entry (a trade-in's full page). */
  onSearchPush?: (patch: Partial<TradeInsSearch>) => void
  /** Opens the add form (`new=true`) as a new history entry. */
  onCreate: () => void
}) {
  const { user } = useAuth()
  const books = user ? isBooksRole(user.role) : false
  // A trade-in records a purchase, so starting one needs that permission too.
  // Past trade-ins stay readable after the shop turns trade-ins off.
  const tradeInsOn = useShopCapabilities().trade_ins
  const canWrite = books && tradeInsOn && can(user, "purchase_record")
  const canAddCustomer = books && can(user, "party_write")

  const [customerSheet, setCustomerSheet] = useState({ open: false, key: 0 })
  const parties = useQuery({
    queryKey: keys.parties,
    queryFn: fetchParties,
    enabled: customerSheet.open,
  })
  const columns = useMemo(() => tradeInColumns(), [])
  const filters = useMemo(() => tradeInFilters(), [])
  const groups = useMemo(() => tradeInGroups(), [])

  return (
    <DatabaseRegisterPage
      definition={{
        title: "Trade-ins",
        icon: CardExchange01Icon,
        moreLabel: "More trade-in actions",
        noun: ["trade-in", "trade-ins"],
        views: {
          storageKey: TRADE_IN_VIEWS_STORAGE_KEY,
          defaults: DEFAULT_TRADE_IN_VIEWS,
          firstGroup: "status",
        },
        columns,
        filters,
        groups,
        rowId: tradeInId,
        rowLabel: tradeInRowLabel,
        face: tradeInFace,
        rowMuted: tradeInCancelled,
        // Status and Date rules the query cannot say hold on its rows.
        rowInView: (row, view) => passesServerRules(row, view, columns),
        search: {
          label: "Search trade-ins",
          placeholder: "Find number, customer, item or note…",
        },
        source: {
          kind: "paged",
          queryOf: tradeInQueryOf,
          queryKey: tradeInKey,
          fetchPage: fetchTradeIns,
          // A trade-in's status changes only when it is cancelled, so cards
          // do not move between lanes.
          lanes: {
            status: (query, option) =>
              !query.status || query.status === option.value
                ? { ...query, status: option.value as RegisterRecordStatus }
                : null,
          },
          lanePageSize: LANE_PAGE_SIZE,
        },
        empty: { icon: CardExchange01Icon, words: tradeInsEmptyWords },
        loadError: {
          title: "Could not load trade-ins",
          recovery:
            "Trade-ins could not be loaded. Check the connection and try again.",
        },
      }}
      url={{ search, onChange: onSearchChange, onPush: onSearchPush }}
      access={{ allowed: books, action: "view trade-ins" }}
      legacy={[
        {
          // An older link's Cancelled tab or status filter.
          when: (current) => Boolean(current.view || current.status),
          view: (view, current) =>
            (current.view === "cancelled" || current.status === "cancelled") &&
            cancelledView(view),
          drop: { view: undefined, status: undefined },
        },
      ]}
      record={{
        key: "trade",
        layoutStorageKey: TRADE_IN_LAYOUT_STORAGE_KEY,
        fullPage: "in-place",
        render: (slot) => (
          <TradeInSheet
            sheetLayout={slot.sheetLayout}
            presentation={slot.presentation}
            onBack={slot.onBack}
            tradeId={slot.id}
            row={slot.row}
            adding={slot.adding}
            onClose={slot.onClose}
            ids={slot.ids}
            onSwitch={slot.onSwitch}
            // The sale's id opens the trade-in it belongs to.
            onSaved={(saved: SavedTradeIn) => slot.onAdded(saved.sale.id)}
          />
        ),
      }}
      newRecord={{
        allowed: canWrite,
        label: "New trade-in",
        key: "new",
        start: onCreate,
        inLanes: false,
        saved: "Trade-in saved.",
      }}
      moreActions={[
        ...(canAddCustomer
          ? [
              {
                label: "Add trade-in customer",
                icon: UserAdd01Icon,
                onSelect: () =>
                  setCustomerSheet((current) => ({
                    open: true,
                    key: current.key + 1,
                  })),
              },
            ]
          : []),
        {
          label: "Devices in stock",
          icon: SmartPhone01Icon,
          render: <Link to="/devices" />,
        },
      ]}
    >
      {canAddCustomer ? (
        <PartyCreateSheet
          key={customerSheet.key}
          open={customerSheet.open}
          onOpenChange={(open) =>
            setCustomerSheet((current) => ({ ...current, open }))
          }
          origin="trade_in"
          kind="both"
          existingParties={parties.data ?? []}
          onSelected={() => undefined}
        />
      ) : null}
    </DatabaseRegisterPage>
  )
}
