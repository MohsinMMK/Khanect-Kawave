import { HugeiconsIcon } from "@hugeicons/react"
import {
  Calendar03Icon,
  CheckmarkCircle02Icon,
  DeliveryReturn01Icon,
  Location01Icon,
  Note01Icon,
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
import { statusOptions } from "@/components/database/database-status"
import { IconTile } from "@/components/icon-tile"
import { formatShop } from "@/lib/shop-time"
import type { TransferSummary } from "@/lib/types"

import {
  TRANSFER_STATUSES,
  transferRoute,
  transferStatusLabel,
} from "./transfer-register-model"

/*
 * The Transfers register as a shared database (DESIGN.md "Database views"):
 * its columns, the Status and Location filters, the Status board and the
 * views it starts with. The API returns every transfer at once, newest
 * first, so the shared engine filters, searches and sorts them in the
 * browser by each column's type; the Status and Location chips are
 * `transferInView`. A transfer's status
 * changes only by sending, receiving, sending back, writing off or
 * discarding it (in its page), and its route and note are set when it is
 * drafted: no draft can be edited afterwards, so every cell only shows.
 */

export const TRANSFER_VIEWS_STORAGE_KEY = "kawave.transfers.views.v1"

const TRANSFER_STATUS_OPTIONS: readonly DatabaseOption[] = statusOptions(
  "transfer",
  TRANSFER_STATUSES,
  transferStatusLabel
)

const OPEN_STATUSES = ["draft", "dispatched", "partially_received"]
const DONE_STATUSES = ["received", "closed", "cancelled"]

const SECONDARY_COLUMNS = ["note", "completed"]
const CARD_HIDDEN = [...SECONDARY_COLUMNS, "created", "sent", "status"]

export const DEFAULT_TRANSFER_VIEWS: readonly DatabaseView[] = [
  makeView({
    id: "all",
    name: "All transfers",
    layout: "table",
    hidden: SECONDARY_COLUMNS,
  }),
  makeView({
    id: "open",
    name: "Open",
    layout: "table",
    filters: { status: OPEN_STATUSES },
    hidden: SECONDARY_COLUMNS,
  }),
  makeView({
    id: "done",
    name: "Done",
    layout: "table",
    filters: { status: DONE_STATUSES },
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

export function transferFilters(
  locationOptions: readonly DatabaseOption[]
): DatabaseFilter[] {
  return [
    {
      id: "status",
      label: "Status",
      icon: CheckmarkCircle02Icon,
      options: TRANSFER_STATUS_OPTIONS,
      multiple: true,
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
  "A transfer's status changes when it is sent, received, sent back or discarded"

export function transferGroups(): DatabaseGroup<TransferSummary>[] {
  return [
    {
      id: "status",
      label: "Status",
      icon: CheckmarkCircle02Icon,
      options: TRANSFER_STATUS_OPTIONS,
      of: (row) => row.status,
      locked: STATUS_LOCKED,
    },
  ]
}

/**
 * Whether a transfer passes the view's Status and Location chips. The
 * Location chip matches either end of the route.
 */
export function transferInView(
  row: TransferSummary,
  view: Pick<DatabaseView, "filters">
): boolean {
  const statuses = view.filters.status ?? []
  const location = view.filters.location?.[0]
  return (
    (statuses.length === 0 || statuses.includes(row.status)) &&
    (!location ||
      row.source_location_id === location ||
      row.dest_location_id === location)
  )
}

/** The text the search reads: both ends of the route and the note. */
export function transferSearchText(
  row: TransferSummary,
  locationName: (id: string) => string
): string {
  return [
    locationName(row.source_location_id),
    locationName(row.dest_location_id),
    row.note,
  ].join(" ")
}

function transferTile() {
  return (
    <IconTile size="xs">
      <HugeiconsIcon
        icon={DeliveryReturn01Icon}
        aria-hidden="true"
        className="size-4"
      />
    </IconTile>
  )
}

/** Every Transfers column; a transfer never changes in the register. */
export function transferColumns(
  locationName: (id: string) => string
): DatabaseColumn<TransferSummary>[] {
  return [
    {
      id: "route",
      label: "From → To",
      icon: DeliveryReturn01Icon,
      width: 280,
      title: true,
      type: "text",
      sortable: true,
      value: (row) => transferRoute(row, locationName),
      cell: (row, wrapped) => (
        <span className="flex min-w-0 flex-1 items-center gap-2 ps-2">
          {transferTile()}
          <DatabaseTextCell
            title
            value={transferRoute(row, locationName)}
            label="From → To"
            wrapped={wrapped}
          />
        </span>
      ),
    },
    {
      id: "status",
      label: "Status",
      icon: CheckmarkCircle02Icon,
      width: 170,
      // Sorts in the workflow's order: Draft, On its way, ... Discarded.
      type: "status",
      options: TRANSFER_STATUS_OPTIONS,
      filter: "status",
      group: "status",
      hint: STATUS_LOCKED,
      value: (row) => row.status,
      preview: (row) => transferStatusLabel(row.status),
      cell: (row, wrapped) => (
        <DatabaseSelectCell
          readOnly
          value={row.status}
          label="Status"
          options={TRANSFER_STATUS_OPTIONS}
          wrapped={wrapped}
        />
      ),
    },
    {
      id: "note",
      label: "Note",
      icon: Note01Icon,
      width: 240,
      type: "text",
      value: (row) => row.note,
      cell: (row, wrapped) => (
        <DatabaseReadCell wrapped={wrapped}>
          <bdi>{row.note}</bdi>
        </DatabaseReadCell>
      ),
    },
    {
      id: "created",
      label: "Created",
      icon: Calendar03Icon,
      width: 170,
      type: "date",
      sortable: true,
      // The instant, not only its day, so transfers of one day keep order.
      compare: (a, b) => a.created_at.localeCompare(b.created_at),
      value: (row) => row.created_at,
      preview: (row) => formatShop(row.created_at),
      cell: (row, wrapped) => (
        <DatabaseReadCell wrapped={wrapped}>
          {formatShop(row.created_at)}
        </DatabaseReadCell>
      ),
    },
    {
      id: "sent",
      label: "Sent",
      icon: Calendar03Icon,
      width: 170,
      type: "date",
      sortable: true,
      // By shop day, unsent drafts last; one day keeps the newest first.
      value: (row) => row.dispatched_at,
      preview: (row) =>
        row.dispatched_at ? formatShop(row.dispatched_at) : null,
      cell: (row, wrapped) => (
        <DatabaseReadCell wrapped={wrapped}>
          {row.dispatched_at ? formatShop(row.dispatched_at) : null}
        </DatabaseReadCell>
      ),
    },
    {
      id: "completed",
      label: "Finished",
      icon: Calendar03Icon,
      width: 170,
      type: "date",
      sortable: true,
      value: (row) => row.completed_at,
      preview: (row) =>
        row.completed_at ? formatShop(row.completed_at) : null,
      cell: (row, wrapped) => (
        <DatabaseReadCell wrapped={wrapped}>
          {row.completed_at ? formatShop(row.completed_at) : null}
        </DatabaseReadCell>
      ),
    },
  ]
}

/** How a transfer reads on a card or a list row. */
export function transferFace(
  row: TransferSummary,
  locationName: (id: string) => string
): DatabaseFace {
  return {
    title: transferRoute(row, locationName),
    leading: transferTile(),
    subtitle: transferStatusLabel(row.status),
    muted: row.status === "cancelled",
  }
}

/** The name screen readers give a row ("Select Main shop → Branch, On its way"). */
export function transferRowLabel(
  row: TransferSummary,
  locationName: (id: string) => string
) {
  return `${transferRoute(row, locationName)}, ${transferStatusLabel(row.status)}`
}
