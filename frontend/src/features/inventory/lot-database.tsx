import { HugeiconsIcon } from "@hugeicons/react"
import {
  Building03Icon,
  Calendar03Icon,
  CheckmarkCircle02Icon,
  Location01Icon,
  PackageIcon,
  Tag01Icon,
} from "@hugeicons/core-free-icons"

import {
  DatabaseReadCell,
  DatabaseSelectCell,
  DatabaseTextCell,
} from "@/components/database/database-cells"
import { recordLink } from "@/components/database/database-links-model"
import { propertyColumn } from "@/components/database/database-property"
import type { DatabaseFace } from "@/components/database/database-layouts"
import {
  makeView,
  viewRules,
  viewSorts,
  type DatabaseColumn,
  type DatabaseFilter,
  type DatabaseGroup,
  type DatabaseOption,
  type DatabaseRule,
  type DatabaseSort,
  type DatabaseView,
} from "@/components/database/database-model"
import { databaseTone } from "@/components/database/database-status"
import { IconTile } from "@/components/icon-tile"
import {
  anyOfValues,
  columnServerRules,
} from "@/components/database/database-server-rules"
import { fetchLotRegister } from "@/lib/api"
import { keys } from "@/lib/query-keys"
import { formatBusinessDate, formatShop } from "@/lib/shop-time"
import { displayQuantity } from "@/lib/money"
import type {
  LotRegisterFilters,
  LotRegisterRow,
  LotRegisterSortKey,
  LotRegisterStatus,
} from "@/lib/types"

import { LOT_STATUSES } from "./inventory-search"
import { lotItemName, lotPlacesSummary, lotStatus } from "./lot-register-model"

/*
 * The Batches & expiry register as a shared database (DESIGN.md "Database
 * views"): its columns, the Status and Location filters, the Status board
 * and the views it starts with. A batch's quantity and status come from
 * receiving, selling and correcting stock, so every cell only shows. The
 * Status and Location chips, the search and the first sort key go to the
 * server (`GET /api/inventory/lots`), and so do typed Status and Location
 * rules that leave one choice; the server's rows are tested again against
 * every Status and Location rule, so what its query cannot say still holds.
 * Rules on other columns narrow the loaded rows only.
 */

export const LOT_VIEWS_STORAGE_KEY = "kawave.lots.views.v1"

const LOT_STATUS_OPTIONS: readonly DatabaseOption[] = LOT_STATUSES.map(
  (status) => ({
    value: status,
    label: lotStatus(status).label,
    tone: databaseTone(lotStatus(status).tone),
  })
)

const SECONDARY_COLUMNS = ["sku", "created"]
const CARD_HIDDEN = [
  ...SECONDARY_COLUMNS,
  "location",
  "supplier",
  "expiry",
  "quantity",
  "status",
]

export const DEFAULT_LOT_VIEWS: readonly DatabaseView[] = [
  makeView({
    id: "all",
    name: "All batches",
    layout: "table",
    hidden: SECONDARY_COLUMNS,
  }),
  makeView({
    id: "expiring",
    name: "Expiring soon",
    layout: "table",
    filters: { status: ["expiring"] },
    hidden: SECONDARY_COLUMNS,
  }),
  makeView({
    id: "expired",
    name: "Expired",
    layout: "table",
    filters: { status: ["expired"] },
    hidden: SECONDARY_COLUMNS,
  }),
  makeView({
    id: "list",
    name: "List",
    layout: "list",
    hidden: CARD_HIDDEN,
  }),
  makeView({
    id: "board",
    name: "Board",
    layout: "board",
    group: "status",
    hidden: CARD_HIDDEN,
  }),
]

/** Columns the server sorts by, keyed by column id. */
const SORT_COLUMNS: Record<string, LotRegisterSortKey> = {
  batch: "batch",
  item: "item",
  expiry: "expiry",
  quantity: "quantity",
  created: "created",
}

type LotSort = `${LotRegisterSortKey}_${"asc" | "desc"}`

/** Soonest expiry first, as the register has always opened. */
function lotSortOf(sort: DatabaseSort | null): LotSort {
  const key = sort ? SORT_COLUMNS[sort.column] : undefined
  return key && sort ? `${key}_${sort.dir}` : "expiry_asc"
}

/** What the register asks the server for. */
type LotQuery = {
  status?: LotRegisterStatus
  location?: string
  search: string
  sort: LotSort
}

/**
 * The one value a chip and a column's server rules leave, or the chip when
 * the rules allow several (the rows are tested against them afterwards).
 * Location is a list column, so its "Contains any of" rules count too.
 */
function serverChoice(
  chip: string | undefined,
  rules: readonly DatabaseRule[],
  column: string
): string | undefined {
  const own = columnServerRules(rules, column).map((rule) =>
    rule.op === "contains_any" ? { ...rule, op: "any_of" } : rule
  )
  const ruled = anyOfValues(own)
  if (!ruled) return chip
  const allowed = ruled.filter((value) => !chip || value === chip)
  return allowed.length === 1 ? allowed[0] : chip
}

/** The server query a view and the settled search ask for. */
export function lotQueryOf(
  view: DatabaseView,
  settledSearch: string
): LotQuery {
  const rules = viewRules(view)
  const status = serverChoice(view.filters.status?.[0], rules, "status")
  return {
    status: LOT_STATUSES.find((value) => value === status),
    location: serverChoice(
      view.filters.location?.[0] || undefined,
      rules,
      "location"
    ),
    search: settledSearch,
    sort: lotSortOf(viewSorts(view)[0] ?? null),
  }
}

/**
 * The server filters for a query: a Status choice asks for that status,
 * and without one the batches with nothing left stay out.
 */
function lotFiltersOf(
  query: LotQuery
): Pick<
  LotRegisterFilters,
  "status" | "in_stock" | "location_id" | "search" | "sort"
> {
  return {
    ...(query.status ? { status: query.status } : { in_stock: true }),
    location_id: query.location,
    search: query.search || undefined,
    sort: query.sort,
  }
}

/**
 * One query's pages at one page size, under the `lots` key so lot
 * changes refresh them.
 */
export function lotRegisterKey(query: LotQuery, limit: number) {
  return keys.lotRegister(JSON.stringify({ ...lotFiltersOf(query), limit }))
}

/** One page of the register for a query. */
export function fetchLotPage(
  query: LotQuery,
  offset: number,
  limit: number,
  signal?: AbortSignal
) {
  return fetchLotRegister({ ...lotFiltersOf(query), offset, limit }, signal)
}

/**
 * The Status board's lanes load their own pages, so each counts all its
 * batches; a view's Status filter leaves the other lanes out.
 */
export function lotStatusLane(
  query: LotQuery,
  option: DatabaseOption
): LotQuery | null {
  const status = LOT_STATUSES.find((value) => value === option.value)
  if (!status || (query.status && query.status !== status)) return null
  return { ...query, status }
}

export function lotFilters(
  locationOptions: readonly DatabaseOption[]
): DatabaseFilter[] {
  return [
    {
      id: "status",
      label: "Status",
      icon: CheckmarkCircle02Icon,
      anyLabel: "Any status",
      options: LOT_STATUS_OPTIONS,
    },
    {
      id: "location",
      label: "Location",
      icon: Location01Icon,
      anyLabel: "Any location",
      options: locationOptions,
    },
  ]
}

const STATUS_LOCKED = "A batch's status follows its stock and expiry date"

export function lotGroups(): DatabaseGroup<LotRegisterRow>[] {
  return [
    {
      id: "status",
      label: "Status",
      icon: CheckmarkCircle02Icon,
      options: LOT_STATUS_OPTIONS,
      of: (row) => row.status,
      locked: STATUS_LOCKED,
    },
  ]
}

function lotTile() {
  return (
    <IconTile size="xs">
      <HugeiconsIcon icon={Tag01Icon} aria-hidden="true" className="size-4" />
    </IconTile>
  )
}

/**
 * Every Batches & expiry column; stock only moves through postings. With
 * the shop's locations, Location filters by the places holding the batch.
 */
export function lotColumns({
  locationOptions = [],
}: {
  locationOptions?: readonly DatabaseOption[]
} = {}): DatabaseColumn<LotRegisterRow>[] {
  return [
    {
      id: "batch",
      type: "identifier",
      label: "Batch number",
      icon: Tag01Icon,
      width: 220,
      title: true,
      sortable: true,
      value: (row) => row.supplier_lot_code,
      cell: (row, wrapped) => (
        <span className="flex min-w-0 flex-1 items-center gap-2 ps-2">
          {lotTile()}
          <DatabaseTextCell
            title
            value={row.supplier_lot_code}
            label="Batch number"
            wrapped={wrapped}
          />
        </span>
      ),
    },
    propertyColumn<LotRegisterRow>({
      type: "relation",
      id: "item",
      label: "Item",
      icon: PackageIcon,
      width: 260,
      sortable: true,
      read: (row) =>
        recordLink("catalog_item", row.variant_id, lotItemName(row)),
    }),
    {
      id: "sku",
      type: "identifier",
      label: "Item code",
      icon: Tag01Icon,
      width: 160,
      value: (row) => row.sku,
      cell: (row, wrapped) => (
        <DatabaseReadCell wrapped={wrapped}>
          <bdi dir="ltr">{row.sku}</bdi>
        </DatabaseReadCell>
      ),
    },
    {
      id: "expiry",
      type: "date",
      label: "Expiry",
      icon: Calendar03Icon,
      width: 150,
      sortable: true,
      value: (row) => row.expiry_date,
      preview: (row) =>
        row.expiry_date ? formatBusinessDate(row.expiry_date) : null,
      cell: (row, wrapped) => (
        <DatabaseReadCell wrapped={wrapped}>
          {row.expiry_date ? formatBusinessDate(row.expiry_date) : null}
        </DatabaseReadCell>
      ),
    },
    {
      id: "quantity",
      type: "quantity",
      label: "Quantity",
      icon: PackageIcon,
      width: 130,
      numeric: true,
      sortable: true,
      value: (row) => Number(row.quantity),
      preview: (row) => <bdi dir="ltr">{displayQuantity(row.quantity)}</bdi>,
      cell: (row) => (
        <DatabaseReadCell numeric>
          <bdi dir="ltr">{displayQuantity(row.quantity)}</bdi>
        </DatabaseReadCell>
      ),
    },
    {
      id: "status",
      type: "status",
      options: LOT_STATUS_OPTIONS,
      serverFilter: true,
      label: "Status",
      icon: CheckmarkCircle02Icon,
      width: 160,
      filter: "status",
      group: "status",
      hint: STATUS_LOCKED,
      value: (row) => row.status,
      preview: (row) => lotStatus(row.status).label,
      cell: (row, wrapped) => (
        <DatabaseSelectCell
          readOnly
          value={row.status}
          label="Status"
          options={LOT_STATUS_OPTIONS}
          wrapped={wrapped}
        />
      ),
    },
    {
      id: "location",
      type: "tags",
      // Rules choose places by id only when the shop's locations are known.
      ...(locationOptions.length
        ? {
            options: locationOptions,
            filterValue: (row: LotRegisterRow) =>
              row.locations.map((place) => place.location_id),
            serverFilter: true,
          }
        : {}),
      label: "Location",
      icon: Location01Icon,
      width: 180,
      filter: "location",
      value: (row) => lotPlacesSummary(row.locations),
      cell: (row, wrapped) => (
        <DatabaseReadCell wrapped={wrapped}>
          {lotPlacesSummary(row.locations)}
        </DatabaseReadCell>
      ),
    },
    propertyColumn<LotRegisterRow>({
      type: "relation",
      id: "supplier",
      label: "Supplier",
      icon: Building03Icon,
      width: 200,
      read: (row) => recordLink("supplier", row.supplier_id, row.supplier_name),
    }),
    {
      id: "created",
      type: "date",
      label: "Received",
      icon: Calendar03Icon,
      width: 170,
      sortable: true,
      value: (row) => row.created_at,
      preview: (row) => formatShop(row.created_at),
      cell: (row, wrapped) => (
        <DatabaseReadCell wrapped={wrapped}>
          {formatShop(row.created_at)}
        </DatabaseReadCell>
      ),
    },
  ]
}

/** How a batch reads on a card or a list row. */
export function lotFace(row: LotRegisterRow): DatabaseFace {
  return {
    title: row.supplier_lot_code,
    leading: lotTile(),
    subtitle: lotItemName(row),
    muted: row.status === "empty",
  }
}

/** The name screen readers give a row ("Select LOT-7, Cola 330ml"). */
export function lotRowLabel(row: LotRegisterRow) {
  return `${row.supplier_lot_code}, ${lotItemName(row)}`
}
