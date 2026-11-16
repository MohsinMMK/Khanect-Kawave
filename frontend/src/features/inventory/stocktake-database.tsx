import { HugeiconsIcon } from "@hugeicons/react"
import {
  Calendar03Icon,
  CheckListIcon,
  CheckmarkCircle02Icon,
  Location01Icon,
  PackageIcon,
  Task01Icon,
} from "@hugeicons/core-free-icons"

import {
  DatabaseReadCell,
  DatabaseSelectCell,
  DatabaseTextCell,
} from "@/components/database/database-cells"
import type { DatabaseFace } from "@/components/database/database-layouts"
import {
  makeView,
  type DatabaseColumn,
  type DatabaseFilter,
  type DatabaseGroup,
  type DatabaseOption,
  type DatabaseView,
} from "@/components/database/database-model"
import { databaseTone } from "@/components/database/database-status"
import { IconTile } from "@/components/icon-tile"
import { MoneyText } from "@/components/money-text"
import { displayQuantity, formatCount } from "@/lib/money"
import { formatShop } from "@/lib/shop-time"
import type { StocktakeLine, StocktakeSummary } from "@/lib/types"

import {
  STOCKTAKE_STATES,
  stocktakeName,
  stocktakeState,
  stocktakeStateKey,
} from "./stocktake-register-model"
import { sessionLocation } from "./stocktake-state"

/*
 * The Stock counts register as a shared database (DESIGN.md "Database
 * views"): its columns, the Status and Location filters, the Status board
 * and the views it starts with. A count's state comes from counting,
 * refreshing and applying it (the count itself, opened from its peek), and
 * an applied count is a posted stock record, so every cell only shows. The
 * list is one request, so the shared engine filters, searches and sorts it
 * on the client by each column's type; the Status and Location chips are
 * `stocktakeInView`.
 */

export const STOCKTAKE_VIEWS_STORAGE_KEY = "kawave.stocktakes.views.v1"

// A new count always starts as a Draft: the other lanes offer no New.
const STOCKTAKE_STATUS_OPTIONS: readonly DatabaseOption[] =
  STOCKTAKE_STATES.map((state) => ({
    value: state.key,
    label: state.label,
    tone: databaseTone(state.tone),
    ...(state.key === "draft" ? {} : { noNew: true }),
  }))

const SECONDARY_COLUMNS = ["started"]
const CARD_HIDDEN = [...SECONDARY_COLUMNS, "status", "counted", "updated"]

export const DEFAULT_STOCKTAKE_VIEWS: readonly DatabaseView[] = [
  makeView({
    id: "all",
    name: "All counts",
    layout: "table",
    hidden: SECONDARY_COLUMNS,
  }),
  makeView({
    id: "open",
    name: "Open",
    layout: "table",
    filters: { status: ["draft", "out_of_date"] },
    hidden: SECONDARY_COLUMNS,
  }),
  makeView({
    id: "applied",
    name: "Applied",
    layout: "table",
    filters: { status: ["applied"] },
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

export function stocktakeFilters(
  locationOptions: readonly DatabaseOption[]
): DatabaseFilter[] {
  return [
    {
      id: "status",
      label: "Status",
      icon: CheckmarkCircle02Icon,
      anyLabel: "Any status",
      multiple: true,
      options: STOCKTAKE_STATUS_OPTIONS,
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

const STATUS_LOCKED =
  "A count's status follows counting, refreshing and applying it"

export function stocktakeGroups(): DatabaseGroup<StocktakeSummary>[] {
  return [
    {
      id: "status",
      label: "Status",
      icon: CheckmarkCircle02Icon,
      options: STOCKTAKE_STATUS_OPTIONS,
      of: (row) => stocktakeStateKey(row),
      locked: STATUS_LOCKED,
    },
  ]
}

function stocktakeTile() {
  return (
    <IconTile size="xs">
      <HugeiconsIcon icon={Task01Icon} aria-hidden="true" className="size-4" />
    </IconTile>
  )
}

/** Every Stock counts column; counting happens in the count itself. */
export function stocktakeColumns(): DatabaseColumn<StocktakeSummary>[] {
  return [
    {
      id: "name",
      label: "Count",
      icon: Task01Icon,
      width: 260,
      title: true,
      type: "text",
      sortable: true,
      value: (row) => stocktakeName(row),
      cell: (row, wrapped) => (
        <span className="flex min-w-0 flex-1 items-center gap-2 ps-2">
          {stocktakeTile()}
          <DatabaseTextCell
            title
            value={stocktakeName(row)}
            label="Count"
            wrapped={wrapped}
          />
        </span>
      ),
    },
    {
      id: "location",
      label: "Location",
      icon: Location01Icon,
      width: 200,
      // Its choices are the locations among the loaded counts.
      type: "select",
      sortable: true,
      filter: "location",
      value: (row) => sessionLocation(row),
      cell: (row, wrapped) => (
        <DatabaseReadCell wrapped={wrapped}>
          <bdi>{sessionLocation(row)}</bdi>
        </DatabaseReadCell>
      ),
    },
    {
      id: "status",
      label: "Status",
      icon: CheckmarkCircle02Icon,
      width: 160,
      // Sorts in the workflow's order: Draft, Out of date, Applied.
      type: "status",
      options: STOCKTAKE_STATUS_OPTIONS,
      sortable: true,
      filter: "status",
      group: "status",
      hint: STATUS_LOCKED,
      value: (row) => stocktakeState(row).label,
      filterValue: (row) => stocktakeStateKey(row),
      preview: (row) => stocktakeState(row).label,
      cell: (row, wrapped) => (
        <DatabaseSelectCell
          readOnly
          value={stocktakeStateKey(row)}
          label="Status"
          options={STOCKTAKE_STATUS_OPTIONS}
          wrapped={wrapped}
        />
      ),
    },
    {
      id: "counted",
      label: "Counted",
      icon: CheckListIcon,
      width: 150,
      type: "number",
      numeric: true,
      sortable: true,
      value: (row) => row.counted_lines,
      preview: (row) => (
        <bdi dir="ltr">
          {formatCount(row.counted_lines)}{" "}
          {row.counted_lines === 1 ? "line" : "lines"}
        </bdi>
      ),
      cell: (row) => (
        <DatabaseReadCell numeric>
          <bdi dir="ltr">
            {formatCount(row.counted_lines)}{" "}
            {row.counted_lines === 1 ? "line" : "lines"}
          </bdi>
        </DatabaseReadCell>
      ),
    },
    {
      id: "started",
      label: "Count started",
      icon: Calendar03Icon,
      width: 180,
      type: "date",
      sortable: true,
      // The instant, not only its day, so counts of one day keep order.
      compare: (a, b) => a.snapshot_at.localeCompare(b.snapshot_at),
      value: (row) => row.snapshot_at,
      preview: (row) => formatShop(row.snapshot_at),
      cell: (row, wrapped) => (
        <DatabaseReadCell wrapped={wrapped}>
          {formatShop(row.snapshot_at)}
        </DatabaseReadCell>
      ),
    },
    {
      id: "updated",
      label: "Updated",
      icon: Calendar03Icon,
      width: 180,
      type: "date",
      sortable: true,
      compare: (a, b) => a.updated_at.localeCompare(b.updated_at),
      value: (row) => row.updated_at,
      preview: (row) => formatShop(row.updated_at),
      cell: (row, wrapped) => (
        <DatabaseReadCell wrapped={wrapped}>
          {formatShop(row.updated_at)}
        </DatabaseReadCell>
      ),
    },
  ]
}

/** Whether a count passes the view's Status and Location chips. */
export function stocktakeInView(
  row: StocktakeSummary,
  view: Pick<DatabaseView, "filters">
): boolean {
  const statuses = view.filters.status ?? []
  const location = view.filters.location?.[0]
  return (
    (!statuses.length || statuses.includes(stocktakeStateKey(row))) &&
    (!location || row.location_id === location)
  )
}

/** The text the search reads: the note and the location. */
export function stocktakeSearchText(row: StocktakeSummary): string {
  return [row.note, row.location_name, row.location_code]
    .filter(Boolean)
    .join(" ")
}

/**
 * The counts in their loaded order: the latest update first, so a view
 * with no sort keeps showing the count just worked on at the top.
 */
export function latestUpdatedFirst(
  rows: readonly StocktakeSummary[] | undefined
): StocktakeSummary[] | undefined {
  return rows
    ? [...rows].sort((a, b) => b.updated_at.localeCompare(a.updated_at))
    : undefined
}

/** How a count reads on a card or a list row. */
export function stocktakeFace(row: StocktakeSummary): DatabaseFace {
  return {
    title: stocktakeName(row),
    leading: stocktakeTile(),
    subtitle: sessionLocation(row),
    muted: false,
  }
}

/** The name screen readers give a row ("Select End-of-week check, Main shop"). */
export function stocktakeRowLabel(row: StocktakeSummary) {
  return `${stocktakeName(row)}, ${sessionLocation(row)}`
}

/**
 * An applied count's lines (or those of a count this person may not
 * edit) as read-only columns: the item, what was expected, what was
 * counted and the difference. The live counting editor keeps its own
 * table. The lines stay as counted: no filter or sort hides one.
 */
export function countLineColumns({
  itemName,
  deviceLabel,
}: {
  itemName: (line: StocktakeLine) => string
  deviceLabel: (deviceId: string) => string
}): DatabaseColumn<StocktakeLine>[] {
  const detail = (line: StocktakeLine) =>
    `${line.sku}${line.device_id ? ` · ${deviceLabel(line.device_id)}` : ""}`
  return [
    {
      id: "item",
      label: "Item",
      icon: Task01Icon,
      width: 320,
      title: true,
      type: "text",
      noRules: true,
      value: itemName,
      cell: (line) => (
        <DatabaseReadCell wrapped>
          <div>
            <p>{itemName(line)}</p>
            <p className="text-xs text-muted-foreground">{detail(line)}</p>
          </div>
        </DatabaseReadCell>
      ),
    },
    {
      id: "expected",
      label: "Expected",
      icon: PackageIcon,
      width: 130,
      type: "quantity",
      noRules: true,
      numeric: true,
      value: (line) => Number(line.expected_quantity),
      cell: (line) => (
        <DatabaseReadCell numeric>
          {displayQuantity(line.expected_quantity)}
        </DatabaseReadCell>
      ),
    },
    {
      id: "counted",
      label: "Counted",
      icon: CheckListIcon,
      width: 130,
      type: "quantity",
      noRules: true,
      numeric: true,
      // The count itself: never hidden or renamed.
      locked: true,
      value: (line) =>
        line.counted_quantity === null ? null : Number(line.counted_quantity),
      cell: (line) => (
        <DatabaseReadCell numeric>
          {line.counted_quantity === null
            ? "—"
            : displayQuantity(line.counted_quantity)}
        </DatabaseReadCell>
      ),
    },
    {
      id: "variance",
      label: "Difference",
      icon: CheckmarkCircle02Icon,
      width: 150,
      type: "quantity",
      noRules: true,
      numeric: true,
      value: (line) =>
        line.variance_quantity === null ? null : Number(line.variance_quantity),
      cell: (line) => (
        <DatabaseReadCell numeric wrapped>
          <div>
            <p>
              {line.variance_quantity === null
                ? "—"
                : displayQuantity(line.variance_quantity)}
            </p>
            {line.variance_value ? (
              <p className="text-xs text-muted-foreground">
                <MoneyText value={line.variance_value} />
              </p>
            ) : null}
          </div>
        </DatabaseReadCell>
      ),
    },
  ]
}
