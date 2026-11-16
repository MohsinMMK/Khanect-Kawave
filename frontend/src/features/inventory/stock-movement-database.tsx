import { Link } from "@tanstack/react-router"
import { HugeiconsIcon } from "@hugeicons/react"
import {
  Calendar03Icon,
  Location01Icon,
  Money03Icon,
  Package01Icon,
  PackageIcon,
  PackageReceive01Icon,
  Tag01Icon,
} from "@hugeicons/core-free-icons"

import {
  DatabaseReadCell,
  DatabaseStatusCell,
  DatabaseStatusChip,
  DatabaseTextCell,
} from "@/components/database/database-cells"
import type { DatabaseFace } from "@/components/database/database-layouts"
import {
  makeView,
  viewRules,
  type DatabaseColumn,
  type DatabaseFilter,
  type DatabaseGroup,
  type DatabaseOption,
  type DatabaseView,
} from "@/components/database/database-model"
import { IconTile } from "@/components/icon-tile"
import { MoneyText } from "@/components/money-text"
import { buttonVariants } from "@/components/ui/button"
import {
  anyOfValues,
  columnServerRules,
  dayRangeOfRules,
  intersectRanges,
} from "@/components/database/database-server-rules"
import { formatMoney } from "@/lib/money"
import { formatShop, shopToday } from "@/lib/shop-time"
import type { StatusTone } from "@/lib/status-tones"
import type { StockMovement, StockMovementFilters } from "@/lib/types"
import { cn } from "@/lib/utils"

import {
  EVENT_KINDS,
  movementDirection,
  movementLabel,
  movementLocation,
  movementQuantity,
} from "./stock-movement-display"
import { movementItemName, movementSource } from "./stock-movement-model"

/*
 * Stock history as a shared database (DESIGN.md "Database views"): its
 * columns, the Type, Date, Location and Item filters, the Type board and
 * the views it starts with. Stock history is posted fact, so every cell
 * only shows. The filters, the search and the rules on the Date, Type and
 * Location columns (`serverFilter`) go to the server, which sorts newest
 * first; it says one type and one location, so a rule that allows several
 * is tested on the rows it sent (`passesServerRules`). Other rules narrow
 * the loaded rows only.
 */

export const MOVEMENT_VIEWS_STORAGE_KEY = "kawave.stock-movements.views.v1"

const MOVEMENT_KIND_OPTIONS: readonly DatabaseOption[] = EVENT_KINDS.map(
  (kind) => ({ value: kind.value, label: kind.label })
)

/** The Date filter's ranges, counted in the shop's own days. */
const DATE_PRESETS = [
  "today",
  "last-7-days",
  "last-30-days",
  "this-month",
  "last-month",
  "this-year",
] as const

type DatePreset = (typeof DATE_PRESETS)[number]

const DATE_OPTIONS: readonly DatabaseOption[] = [
  { value: "today", label: "Today" },
  { value: "last-7-days", label: "Last 7 days" },
  { value: "last-30-days", label: "Last 30 days" },
  { value: "this-month", label: "This month" },
  { value: "last-month", label: "Last month" },
  { value: "this-year", label: "This year" },
]

function parseDay(day: string) {
  const [year, month, date] = day.split("-").map(Number)
  return new Date(Date.UTC(year, month - 1, date))
}

function formatDay(day: Date) {
  return day.toISOString().slice(0, 10)
}

function addDays(day: string, days: number) {
  const next = parseDay(day)
  next.setUTCDate(next.getUTCDate() + days)
  return formatDay(next)
}

/** A preset as inclusive business dates ending on or before `today`. */
function movementDateRange(
  preset: DatePreset,
  today: string
): { from: string; to: string } {
  const day = parseDay(today)
  const year = day.getUTCFullYear()
  const month = day.getUTCMonth()
  switch (preset) {
    case "today":
      return { from: today, to: today }
    case "last-7-days":
      return { from: addDays(today, -6), to: today }
    case "last-30-days":
      return { from: addDays(today, -29), to: today }
    case "this-month":
      return { from: formatDay(new Date(Date.UTC(year, month, 1))), to: today }
    case "last-month":
      return {
        from: formatDay(new Date(Date.UTC(year, month - 1, 1))),
        to: formatDay(new Date(Date.UTC(year, month, 0))),
      }
    case "this-year":
      return { from: formatDay(new Date(Date.UTC(year, 0, 1))), to: today }
  }
}

const CARD_HIDDEN = ["code", "date", "location", "value", "source"]

export const DEFAULT_MOVEMENT_VIEWS: readonly DatabaseView[] = [
  makeView({
    id: "all",
    name: "All entries",
    layout: "table",
  }),
  makeView({
    id: "sale",
    name: "Sales",
    layout: "table",
    filters: { kind: ["sale"] },
  }),
  makeView({
    id: "receipt",
    name: "Stock received",
    layout: "table",
    filters: { kind: ["receipt"] },
  }),
  makeView({
    id: "adjustment",
    name: "Corrections",
    layout: "table",
    filters: { kind: ["adjustment"] },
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
    group: "kind",
    hidden: CARD_HIDDEN,
  }),
]

/** What the register asks the server for. */
export type MovementQuery = {
  kind?: string
  /** Inclusive shop business dates, `YYYY-MM-DD`. */
  from?: string
  to?: string
  location?: string
  item?: string
  search: string
}

/**
 * The one value a chip and a column's "Is any of" rules leave, if exactly
 * one; else the chip's own value (the rows are tested again).
 */
function serverChoice(
  chip: string | undefined,
  rules: ReturnType<typeof viewRules>,
  column: string
): string | undefined {
  const ruled = anyOfValues(columnServerRules(rules, column))
  if (!ruled) return chip
  const allowed = ruled.filter((value) => !chip || value === chip)
  return allowed.length === 1 ? allowed[0] : chip
}

/**
 * The server query a view and the settled search ask for: the chips, and
 * the Date, Type and Location rules the query can say.
 */
export function movementQueryOf(
  view: DatabaseView,
  settledSearch: string,
  today: string = shopToday()
): MovementQuery {
  const chosen = view.filters
  const rules = viewRules(view)
  const preset = DATE_PRESETS.find((value) => value === chosen.date?.[0])
  const range = intersectRanges(
    preset ? movementDateRange(preset, today) : {},
    dayRangeOfRules(columnServerRules(rules, "date"), today)
  )
  const kind = serverChoice(
    EVENT_KINDS.find((option) => option.value === chosen.kind?.[0])?.value,
    rules,
    "type"
  )
  return {
    kind: EVENT_KINDS.find((option) => option.value === kind)?.value,
    from: range.from,
    to: range.to,
    location: serverChoice(
      chosen.location?.[0] || undefined,
      rules,
      "location"
    ),
    item: chosen.item?.[0] || undefined,
    search: settledSearch,
  }
}

/** The request filters for a query. */
export function movementFiltersOf(query: MovementQuery): StockMovementFilters {
  return {
    event_kind: query.kind,
    from_date: query.from,
    to_date: query.to,
    location_id: query.location,
    variant_id: query.item,
    search: query.search || undefined,
  }
}

export function movementFilters({
  locationOptions,
  itemOptions,
}: {
  locationOptions: readonly DatabaseOption[]
  itemOptions: readonly DatabaseOption[]
}): DatabaseFilter[] {
  return [
    {
      id: "kind",
      label: "Type",
      icon: Tag01Icon,
      anyLabel: "Any type",
      options: MOVEMENT_KIND_OPTIONS,
    },
    {
      id: "date",
      label: "Date",
      icon: Calendar03Icon,
      anyLabel: "Any date",
      options: DATE_OPTIONS,
    },
    {
      id: "location",
      label: "Location",
      icon: Location01Icon,
      anyLabel: "Any location",
      options: locationOptions,
    },
    {
      id: "item",
      label: "Item",
      icon: PackageIcon,
      anyLabel: "Any item",
      options: itemOptions,
    },
  ]
}

const KIND_LOCKED = "A stock entry is a posted record and never changes"

export function movementGroups(): DatabaseGroup<StockMovement>[] {
  return [
    {
      id: "kind",
      label: "Type",
      icon: Tag01Icon,
      options: MOVEMENT_KIND_OPTIONS,
      of: (row) => row.event_kind,
      locked: KIND_LOCKED,
    },
  ]
}

function movementTile() {
  return (
    <IconTile size="xs">
      <HugeiconsIcon
        icon={Package01Icon}
        aria-hidden="true"
        className="size-4"
      />
    </IconTile>
  )
}

function sourceCell(row: StockMovement) {
  return row.document_id ? (
    <Link
      to="/documents/$documentId"
      params={{ documentId: row.document_id }}
      className={cn(
        buttonVariants({ variant: "link", size: "text-link" }),
        "whitespace-nowrap"
      )}
    >
      {row.document_number ?? "Document"}
    </Link>
  ) : (
    <bdi>{movementSource(row)}</bdi>
  )
}

/** Stock in reads as success; stock out stays quiet. */
function typeTone(row: StockMovement): StatusTone {
  return movementDirection(row) === "in" ? "success" : "muted"
}

function typeDot(row: StockMovement) {
  return (
    <DatabaseStatusChip tone={typeTone(row)}>
      {movementLabel(row)}
    </DatabaseStatusChip>
  )
}

/**
 * The IMEI and serial values the server sent with the row ("Device" when
 * the device has none), or undefined when the row came without them, so a
 * caller falls back to looking the device up.
 */
export function movementDeviceText(
  row: Pick<StockMovement, "device_identifiers">
): string | undefined {
  if (row.device_identifiers === undefined) return undefined
  return row.device_identifiers || "Device"
}

function codeText(
  row: StockMovement,
  deviceLabel: (deviceId: string) => string
) {
  if (!row.device_id) return row.sku
  return `${row.sku} · ${movementDeviceText(row) ?? deviceLabel(row.device_id)}`
}

/**
 * Every Stock history column. A device is named by its IMEI or serial
 * number (the row's own `device_identifiers`, else `deviceLabel`), never
 * its record id.
 */
export function movementColumns({
  deviceLabel,
  locationOptions = [],
}: {
  deviceLabel: (deviceId: string) => string
  /** The Location rule's choices; without them it offers the loaded ones. */
  locationOptions?: readonly DatabaseOption[]
}): DatabaseColumn<StockMovement>[] {
  return [
    {
      id: "item",
      label: "Item",
      icon: Package01Icon,
      width: 280,
      title: true,
      type: "text",
      value: movementItemName,
      cell: (row, wrapped) => (
        <span className="flex min-w-0 flex-1 items-center gap-2 ps-2">
          {movementTile()}
          <DatabaseTextCell
            title
            value={movementItemName(row)}
            label="Item"
            wrapped={wrapped}
          />
        </span>
      ),
    },
    {
      id: "date",
      label: "Date (shop time)",
      icon: Calendar03Icon,
      width: 190,
      type: "date",
      // The list endpoint takes a range of shop days (`from_date`, `to_date`).
      serverFilter: true,
      filter: "date",
      value: (row) => row.occurred_at,
      preview: (row) => formatShop(row.occurred_at),
      cell: (row, wrapped) => (
        <DatabaseReadCell wrapped={wrapped}>
          <span className="tabular-nums" dir="ltr">
            {formatShop(row.occurred_at)}
          </span>
        </DatabaseReadCell>
      ),
    },
    {
      id: "type",
      label: "Type",
      icon: Tag01Icon,
      width: 220,
      // Rules choose the entry's kind; the cell names it more finely.
      type: "select",
      options: MOVEMENT_KIND_OPTIONS,
      serverFilter: true,
      filter: "kind",
      group: "kind",
      hint: KIND_LOCKED,
      value: movementLabel,
      filterValue: (row) => row.event_kind,
      preview: typeDot,
      cell: (row) => (
        <DatabaseStatusCell tone={typeTone(row)}>
          {movementLabel(row)}
        </DatabaseStatusCell>
      ),
    },
    {
      id: "code",
      label: "Item code",
      icon: Tag01Icon,
      width: 220,
      type: "identifier",
      value: (row) => codeText(row, deviceLabel),
      cell: (row, wrapped) => (
        <DatabaseReadCell wrapped={wrapped}>
          <bdi dir="ltr">{codeText(row, deviceLabel)}</bdi>
        </DatabaseReadCell>
      ),
    },
    {
      id: "location",
      label: "Location",
      icon: Location01Icon,
      width: 180,
      type: "select",
      ...(locationOptions.length
        ? {
            options: locationOptions,
            filterValue: (row: StockMovement) => row.location_id,
          }
        : {}),
      // Only with the locations' ids can a rule go to the server.
      serverFilter: locationOptions.length > 0,
      filter: "location",
      value: movementLocation,
      cell: (row, wrapped) => (
        <DatabaseReadCell wrapped={wrapped}>
          {movementLocation(row)}
        </DatabaseReadCell>
      ),
    },
    {
      id: "quantity",
      label: "Quantity",
      icon: PackageReceive01Icon,
      width: 170,
      type: "quantity",
      numeric: true,
      value: (row) => Number(row.quantity),
      preview: (row) => <bdi dir="ltr">{movementQuantity(row)}</bdi>,
      cell: (row) => (
        <DatabaseReadCell numeric>
          <bdi dir="ltr">{movementQuantity(row)}</bdi>
        </DatabaseReadCell>
      ),
    },
    {
      id: "value",
      label: "Value",
      icon: Money03Icon,
      width: 140,
      type: "money",
      numeric: true,
      money: true,
      // Stock in and stock out share this column, so no Sum or Average:
      // any one figure would read as a false total.
      noSum: true,
      format: (value) => formatMoney(String(value)),
      value: (row) => Number(row.value_amount),
      preview: (row) => <MoneyText value={row.value_amount} />,
      cell: (row) => (
        <DatabaseReadCell numeric>
          <MoneyText value={row.value_amount} />
        </DatabaseReadCell>
      ),
    },
    {
      id: "source",
      label: "Source",
      icon: PackageIcon,
      width: 180,
      type: "text",
      value: movementSource,
      preview: sourceCell,
      cell: (row, wrapped) => (
        <DatabaseReadCell wrapped={wrapped}>{sourceCell(row)}</DatabaseReadCell>
      ),
    },
  ]
}

/** How an entry reads on a card or a list row. */
export function movementFace(row: StockMovement): DatabaseFace {
  return {
    title: movementItemName(row),
    leading: movementTile(),
    subtitle: `${movementLabel(row)} · ${formatShop(row.occurred_at)}`,
  }
}

/** The name screen readers give a row ("Select Cola, Sale, 4 Nov"). */
export function movementRowLabel(row: StockMovement) {
  return `${movementItemName(row)}, ${movementLabel(row)}, ${formatShop(row.occurred_at)}`
}
