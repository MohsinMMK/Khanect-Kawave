import { HugeiconsIcon } from "@hugeicons/react"
import {
  Alert02Icon,
  Building03Icon,
  ChartLineData01Icon,
  PackageIcon,
  PackageReceiveIcon,
  ShoppingCart01Icon,
  Target02Icon,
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
  type DatabaseColumn,
  type DatabaseFilter,
  type DatabaseGroup,
  type DatabaseOption,
  type DatabaseView,
} from "@/components/database/database-model"
import { IconTile } from "@/components/icon-tile"
import { displayQuantity } from "@/lib/money"
import type { ReorderSuggestion } from "@/lib/types"

/*
 * Reorder planning as a shared database (DESIGN.md "Database views"): one
 * row per item with a reorder rule, from `GET /api/reorder-planning`,
 * which returns every rule at once, so the shared engine filters, searches
 * and sorts them in the browser by each column's type (the server's order
 * when nothing sorts); the Need and Supplier chips are
 * `reorderPlanningInView`. Every figure comes from stock,
 * confirmed orders and the item's rule (changed in the rule panel), so
 * every cell only shows and the Need board is locked. Configure and Plan
 * order stay the page's row actions.
 */

type Row = ReorderSuggestion

export const REORDER_PLANNING_VIEWS_STORAGE_KEY =
  "kawave.reorder-planning.views.v1"

export const REORDER_PLANNING_DOWNLOAD_NAME = "Reorder planning"

const NEED_OPTIONS: readonly DatabaseOption[] = [
  { value: "reorder", label: "Needs reorder", tone: "warning" },
  { value: "enough", label: "Enough stock", tone: "secondary" },
]

function needOf(row: Row) {
  return row.needs_reorder ? "reorder" : "enough"
}

// The card's subtitle already names the item code, the suggestion and why
// an item is unavailable.
const CARD_HIDDEN = [
  "code",
  "unavailable",
  "on-hand",
  "outstanding",
  "position",
  "threshold",
  "suggested",
]

/** The old table showed every rule; Needs reorder is the list to act on. */
export const DEFAULT_REORDER_PLANNING_VIEWS: readonly DatabaseView[] = [
  makeView({ id: "all", name: "All rules", layout: "table" }),
  makeView({
    id: "reorder",
    name: "Needs reorder",
    layout: "table",
    filters: { need: ["reorder"] },
  }),
  makeView({ id: "list", name: "List", layout: "list", hidden: CARD_HIDDEN }),
]

/** An item's name as the old table's first line read it. */
export function reorderItemName(row: Row) {
  return `${row.product_name} · ${row.variant_name}`
}

/** The preferred supplier as the old table read it. */
export function reorderSupplierText(row: Row) {
  if (!row.preferred_supplier_name) return "No preferred supplier"
  return row.preferred_supplier_eligible
    ? row.preferred_supplier_name
    : `${row.preferred_supplier_name} · unavailable`
}

/** The suggestion with its pack, as the old Suggested cell read. */
export function reorderSuggestedText(row: Row) {
  const pack =
    row.suggested_transaction_quantity && row.active_pack_symbol
      ? ` · ${displayQuantity(row.suggested_transaction_quantity)} ${row.active_pack_symbol}`
      : ""
  return `${displayQuantity(row.suggested_quantity)}${pack}`
}

/** Why an item cannot be ordered, as the old item cell's warning; null when it can. */
function reorderUnavailableText(row: Row) {
  return row.item_eligible
    ? null
    : (row.item_unavailable_reason ?? "Item is unavailable")
}

/** Whether the page offers Plan order on this row (as the old table). */
export function reorderCanPlan(row: Row) {
  return row.needs_reorder && row.item_eligible
}

/**
 * The Supplier filter's choices: the preferred suppliers the rules name,
 * plus "No preferred supplier" ("") when a rule has none.
 */
export function reorderSupplierOptions(rows: readonly Row[]): DatabaseOption[] {
  const byId = new Map<string, string>()
  let none = false
  for (const row of rows) {
    if (row.preferred_supplier_id && row.preferred_supplier_name)
      byId.set(row.preferred_supplier_id, row.preferred_supplier_name)
    else none = true
  }
  const named = Array.from(byId, ([value, label]) => ({ value, label })).sort(
    (left, right) =>
      left.label.localeCompare(right.label, undefined, { sensitivity: "base" })
  )
  return none
    ? [...named, { value: "none", label: "No preferred supplier" }]
    : named
}

export function reorderPlanningFilters(
  supplierOptions: readonly DatabaseOption[]
): DatabaseFilter[] {
  return [
    {
      id: "need",
      label: "Need",
      icon: ShoppingCart01Icon,
      anyLabel: "Any need",
      options: NEED_OPTIONS,
    },
    {
      id: "supplier",
      label: "Supplier",
      icon: Building03Icon,
      anyLabel: "All suppliers",
      options: supplierOptions,
    },
  ]
}

const NEED_LOCKED =
  "The need follows stock, confirmed orders and the item's reorder rule"

export function reorderPlanningGroups(): DatabaseGroup<Row>[] {
  return [
    {
      id: "need",
      label: "Need",
      icon: ShoppingCart01Icon,
      options: NEED_OPTIONS,
      of: needOf,
      locked: NEED_LOCKED,
    },
  ]
}

/** Whether a rule passes the view's Need and Supplier chips. */
export function reorderPlanningInView(
  row: Row,
  view: Pick<DatabaseView, "filters">
): boolean {
  const need = view.filters.need?.[0]
  const supplier = view.filters.supplier?.[0]
  return (
    (!need || needOf(row) === need) &&
    (!supplier ||
      (supplier === "none"
        ? !row.preferred_supplier_id
        : row.preferred_supplier_id === supplier))
  )
}

/** The text the search reads: item, code and preferred supplier. */
export function reorderPlanningSearchText(row: Row): string {
  return [
    row.product_name,
    row.variant_name,
    row.sku,
    row.preferred_supplier_name,
  ]
    .filter(Boolean)
    .join(" ")
}

function itemTile() {
  return (
    <IconTile size="xs">
      <HugeiconsIcon icon={PackageIcon} aria-hidden="true" className="size-4" />
    </IconTile>
  )
}

function quantityColumn(
  id: string,
  label: string,
  icon: DatabaseColumn<Row>["icon"],
  quantity: (row: Row) => string
): DatabaseColumn<Row> {
  return {
    id,
    label,
    icon,
    width: 120,
    type: "quantity",
    numeric: true,
    sortable: true,
    format: (value) => displayQuantity(String(value)),
    value: (row) => Number(quantity(row)),
    preview: (row) => <bdi dir="ltr">{displayQuantity(quantity(row))}</bdi>,
    cell: (row) => (
      <DatabaseReadCell numeric>
        <bdi dir="ltr">{displayQuantity(quantity(row))}</bdi>
      </DatabaseReadCell>
    ),
  }
}

/** Every Reorder planning column, in the old table's order; each only shows. */
export function reorderPlanningColumns(): DatabaseColumn<Row>[] {
  return [
    {
      id: "item",
      label: "Item",
      icon: PackageIcon,
      width: 280,
      title: true,
      type: "text",
      sortable: true,
      value: reorderItemName,
      cell: (row, wrapped) => (
        <span className="flex min-w-0 flex-1 items-center gap-2 ps-2">
          {itemTile()}
          <DatabaseTextCell
            title
            value={reorderItemName(row)}
            label="Item"
            wrapped={wrapped}
          />
        </span>
      ),
    },
    {
      id: "code",
      label: "Item code",
      icon: PackageIcon,
      width: 170,
      type: "identifier",
      value: (row) => `${row.sku} · ${row.base_unit_symbol}`,
      cell: (row, wrapped) => (
        <DatabaseReadCell wrapped={wrapped}>
          <bdi dir="ltr">{`${row.sku} · ${row.base_unit_symbol}`}</bdi>
        </DatabaseReadCell>
      ),
    },
    {
      id: "unavailable",
      label: "Unavailable",
      icon: Alert02Icon,
      width: 220,
      type: "text",
      value: reorderUnavailableText,
      cell: (row, wrapped) => (
        <DatabaseReadCell wrapped={wrapped}>
          {reorderUnavailableText(row)}
        </DatabaseReadCell>
      ),
    },
    quantityColumn("on-hand", "On hand", PackageIcon, (row) => row.on_hand),
    quantityColumn(
      "outstanding",
      "On order",
      PackageReceiveIcon,
      (row) => row.outstanding_quantity
    ),
    quantityColumn(
      "position",
      "Position",
      ChartLineData01Icon,
      (row) => row.inventory_position
    ),
    {
      id: "threshold",
      label: "Point / target",
      icon: Target02Icon,
      width: 150,
      // Two figures in one cell: read as text.
      type: "text",
      value: (row) =>
        `${displayQuantity(row.reorder_point)} / ${displayQuantity(row.target_quantity)}`,
      cell: (row) => (
        <DatabaseReadCell numeric>
          <bdi dir="ltr">
            {`${displayQuantity(row.reorder_point)} / ${displayQuantity(row.target_quantity)}`}
          </bdi>
        </DatabaseReadCell>
      ),
    },
    {
      id: "suggested",
      label: "Suggested",
      icon: ShoppingCart01Icon,
      width: 170,
      type: "quantity",
      sortable: true,
      hint: "Suggestions use stock on hand and confirmed orders still to arrive",
      // Shows the pack too; sorts and filters by the base quantity.
      value: reorderSuggestedText,
      filterValue: (row) => Number(row.suggested_quantity),
      compare: (a, b) =>
        Number(a.suggested_quantity) - Number(b.suggested_quantity),
      cell: (row) => (
        <DatabaseReadCell numeric>
          <bdi dir="ltr">{reorderSuggestedText(row)}</bdi>
        </DatabaseReadCell>
      ),
    },
    {
      id: "need",
      label: "Need",
      icon: ShoppingCart01Icon,
      width: 150,
      type: "status",
      options: NEED_OPTIONS,
      filter: "need",
      group: "need",
      hint: NEED_LOCKED,
      value: (row) =>
        NEED_OPTIONS.find((option) => option.value === needOf(row))?.label ??
        "",
      filterValue: needOf,
      cell: (row, wrapped) => (
        <DatabaseSelectCell
          readOnly
          value={needOf(row)}
          label="Need"
          options={NEED_OPTIONS}
          wrapped={wrapped}
        />
      ),
    },
    propertyColumn<Row>({
      type: "relation",
      id: "supplier",
      label: "Supplier",
      icon: Building03Icon,
      width: 220,
      sortable: true,
      filter: "supplier",
      read: (row) =>
        recordLink(
          "supplier",
          row.preferred_supplier_id,
          reorderSupplierText(row)
        ),
    }),
  ]
}

/** An item that cannot be ordered reads as finished. */
export function reorderPlanningMuted(row: Row) {
  return !row.item_eligible
}

/** How a rule reads on a card or a list row. */
export function reorderPlanningFace(row: Row): DatabaseFace {
  return {
    title: reorderItemName(row),
    leading: itemTile(),
    subtitle:
      reorderUnavailableText(row) ??
      `${row.sku} · ${reorderSuggestedText(row)}`,
    muted: reorderPlanningMuted(row),
  }
}

/** The name screen readers give a row ("Select Case · Black, CASE-BLK"). */
export function reorderPlanningRowLabel(row: Row) {
  return `${reorderItemName(row)}, ${row.sku}`
}
