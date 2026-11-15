import { Link } from "@tanstack/react-router"
import { HugeiconsIcon } from "@hugeicons/react"
import {
  File01Icon,
  ListViewIcon,
  Location01Icon,
  Money03Icon,
  Note01Icon,
  PackageAddIcon,
  Settings02Icon,
  Tag01Icon,
} from "@hugeicons/core-free-icons"

import {
  DatabaseReadCell,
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
import { IconTile } from "@/components/icon-tile"
import { MoneyText } from "@/components/money-text"
import { buttonVariants } from "@/components/ui/button"
import { formatMoney } from "@/lib/money"
import type { AdjustmentSummary } from "@/lib/types"

import { STOCK_REASON_FILTER_OPTIONS, stockReasonName } from "./stock-reasons"

/*
 * The Stock corrections register as a shared database (DESIGN.md "Database
 * views"): its columns, the Direction, Reason and Location filters, the
 * Reason board and the views it starts with. A saved correction is a posted
 * stock and ledger record, so every cell only shows; the list holds every
 * correction, so the shared engine filters, searches and sorts it on the
 * client by each column's type. The chips and the search's text are
 * `adjustmentInView` and `adjustmentSearchText`.
 */

export const ADJUSTMENT_VIEWS_STORAGE_KEY = "kawave.adjustments.views.v1"

const DIRECTION_OPTIONS: readonly DatabaseOption[] = [
  { value: "removed", label: "Stock removed" },
  { value: "added", label: "Stock added" },
]

const REASON_OPTIONS = STOCK_REASON_FILTER_OPTIONS

const SECONDARY_COLUMNS = ["note", "document"]
const CARD_HIDDEN = [...SECONDARY_COLUMNS, "reason", "lines", "location"]

export const DEFAULT_ADJUSTMENT_VIEWS: readonly DatabaseView[] = [
  makeView({
    id: "all",
    name: "All corrections",
    layout: "table",
    hidden: ["document"],
  }),
  makeView({
    id: "removed",
    name: "Stock removed",
    layout: "table",
    filters: { direction: ["removed"] },
    hidden: ["document"],
  }),
  makeView({
    id: "added",
    name: "Stock added",
    layout: "table",
    filters: { direction: ["added"] },
    hidden: ["document"],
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
    group: "reason",
    hidden: CARD_HIDDEN,
  }),
]

export function adjustmentFilters(
  locationOptions: readonly DatabaseOption[]
): DatabaseFilter[] {
  return [
    {
      id: "direction",
      label: "Direction",
      icon: PackageAddIcon,
      anyLabel: "Any direction",
      options: DIRECTION_OPTIONS,
    },
    {
      id: "reason",
      label: "Reason",
      icon: Tag01Icon,
      anyLabel: "Any reason",
      options: REASON_OPTIONS,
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

/**
 * True when the saved correction belongs under the Direction filter. The
 * list (`GET /api/inventory/adjustments`) sends each correction's net value
 * but not its quantities, so the value's sign is the only direction it
 * carries. A correction worth nothing (zero-cost stock, or lines that net to
 * zero) has no direction the list can tell, so it stays in both views rather
 * than falling out of both.
 */
function inDirection(direction: string | undefined, row: AdjustmentSummary) {
  const value = Number(row.value_total)
  if (!Number.isFinite(value) || value === 0) return true
  if (direction === "removed") return value < 0
  if (direction === "added") return value > 0
  return true
}

/** Whether a correction passes the view's Direction, Reason and Location chips. */
export function adjustmentInView(
  row: AdjustmentSummary,
  view: Pick<DatabaseView, "filters">
): boolean {
  const { direction, reason, location } = view.filters
  return (
    inDirection(direction?.[0], row) &&
    (!reason?.[0] || row.reason_code === reason[0]) &&
    (!location?.[0] || row.location_id === location[0])
  )
}

/** The text the search reads: reason, note and location. */
export function adjustmentSearchText(
  row: AdjustmentSummary,
  locationName: (id: string) => string
): string {
  return [
    stockReasonName(row.reason_code),
    row.note,
    locationName(row.location_id),
  ].join(" ")
}

const REASON_LOCKED = "A saved correction's reason cannot change"

export function adjustmentGroups(): DatabaseGroup<AdjustmentSummary>[] {
  return [
    {
      id: "reason",
      label: "Reason",
      icon: Tag01Icon,
      options: REASON_OPTIONS,
      of: (row) => row.reason_code,
      locked: REASON_LOCKED,
    },
  ]
}

function adjustmentTile() {
  return (
    <IconTile size="xs">
      <HugeiconsIcon
        icon={Settings02Icon}
        aria-hidden="true"
        className="size-4"
      />
    </IconTile>
  )
}

function documentLink(id: string) {
  return id ? (
    <Link
      to="/documents/$documentId"
      params={{ documentId: id }}
      aria-label="View stock correction"
      className={buttonVariants({ variant: "ghost", size: "icon" })}
    >
      <HugeiconsIcon icon={File01Icon} aria-hidden="true" />
    </Link>
  ) : null
}

/** Every Stock corrections column; a saved correction never changes. */
export function adjustmentColumns({
  locationName,
  locationOptions = [],
}: {
  locationName: (id: string) => string
  locationOptions?: readonly DatabaseOption[]
}): DatabaseColumn<AdjustmentSummary>[] {
  return [
    {
      id: "reason",
      label: "Reason",
      icon: Tag01Icon,
      width: 260,
      title: true,
      type: "select",
      options: REASON_OPTIONS,
      sortable: true,
      filter: "reason",
      group: "reason",
      hint: REASON_LOCKED,
      value: (row) => stockReasonName(row.reason_code),
      filterValue: (row) => row.reason_code,
      cell: (row, wrapped) => (
        <span className="flex min-w-0 flex-1 items-center gap-2 ps-2">
          {adjustmentTile()}
          <DatabaseTextCell
            title
            value={stockReasonName(row.reason_code)}
            label="Reason"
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
      type: "select",
      options: locationOptions,
      sortable: true,
      filter: "location",
      value: (row) => locationName(row.location_id),
      filterValue: (row) => row.location_id,
      cell: (row, wrapped) => (
        <DatabaseReadCell wrapped={wrapped}>
          {locationName(row.location_id)}
        </DatabaseReadCell>
      ),
    },
    {
      id: "lines",
      label: "Lines",
      icon: ListViewIcon,
      width: 110,
      type: "number",
      numeric: true,
      sortable: true,
      value: (row) => row.line_count,
      cell: (row) => (
        <DatabaseReadCell numeric>{String(row.line_count)}</DatabaseReadCell>
      ),
    },
    {
      id: "value",
      label: "Value",
      icon: Money03Icon,
      width: 150,
      type: "money",
      numeric: true,
      money: true,
      // Stock added and stock removed share this column, so no Sum or
      // Average: any one figure would read as a false total.
      noSum: true,
      sortable: true,
      filter: "direction",
      format: (value) => formatMoney(String(value)),
      value: (row) => Number(row.value_total),
      preview: (row) => <MoneyText value={row.value_total} />,
      cell: (row) => (
        <DatabaseReadCell numeric>
          <MoneyText value={row.value_total} />
        </DatabaseReadCell>
      ),
    },
    {
      id: "note",
      label: "Note",
      icon: Note01Icon,
      width: 260,
      type: "text",
      sortable: true,
      value: (row) => row.note,
      cell: (row, wrapped) => (
        <DatabaseReadCell wrapped={wrapped}>
          <bdi>{row.note}</bdi>
        </DatabaseReadCell>
      ),
    },
    {
      id: "document",
      label: "Document",
      icon: File01Icon,
      width: 120,
      type: "text",
      // A link to the posted document: every correction has one.
      noRules: true,
      value: (row) => (row.document_id ? "Saved" : ""),
      preview: () => null,
      cell: (row) => (
        <DatabaseReadCell>{documentLink(row.document_id)}</DatabaseReadCell>
      ),
    },
  ]
}

/** How a correction reads on a card or a list row. */
export function adjustmentFace(
  row: AdjustmentSummary,
  locationName: (id: string) => string
): DatabaseFace {
  return {
    title: stockReasonName(row.reason_code),
    leading: adjustmentTile(),
    subtitle: locationName(row.location_id),
  }
}

/** The name screen readers give a row ("Select Damage, Main shop"). */
export function adjustmentRowLabel(
  row: AdjustmentSummary,
  locationName: (id: string) => string
) {
  return `${stockReasonName(row.reason_code)}, ${locationName(row.location_id)}`
}
