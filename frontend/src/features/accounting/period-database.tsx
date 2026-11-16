import { HugeiconsIcon } from "@hugeicons/react"
import {
  Calendar01Icon,
  Calendar03Icon,
  CheckmarkCircle02Icon,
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
import { IconTile } from "@/components/icon-tile"
import { formatBusinessDate } from "@/lib/shop-time"
import type { Period } from "@/lib/types"

/*
 * The accounting periods as a shared database (DESIGN.md "Database views"):
 * their columns, the Status filter and the views they start with. A period
 * has no editable cell: its name and dates are fixed once the books are
 * opened, and Close the books and Reopen the books are explicit,
 * confirmed actions on the period's page, not edits. Periods are loaded
 * whole, so the shared engine searches, filters and sorts them in the
 * browser by each column's type.
 */

export const PERIOD_VIEWS_STORAGE_KEY = "kawave.periods.views.v1"

export const PERIOD_EXPLANATION =
  "An accounting period is the dates your books are open for. Sales, purchases and payments can only be saved on dates inside open books. Close a period once its records are checked, so nothing in it changes. You can reopen it later."

export const PERIOD_STATUS_OPTIONS: readonly DatabaseOption[] = [
  { value: "open", label: "Open", tone: "success" },
  { value: "closed", label: "Closed", tone: "secondary" },
]

const SAVED = "A period keeps its name and dates once the books are open"
const STATUS_LOCKED =
  "Books close and reopen from the period's page, not from a cell"

const NEWEST_FIRST = { column: "dates", dir: "desc" } as const

export const DEFAULT_PERIOD_VIEWS: readonly DatabaseView[] = [
  makeView({
    id: "all",
    name: "All periods",
    layout: "table",
    sort: NEWEST_FIRST,
  }),
  makeView({
    id: "open",
    name: "Open",
    layout: "table",
    filters: { status: ["open"] },
    sort: NEWEST_FIRST,
  }),
  makeView({
    id: "closed",
    name: "Closed",
    layout: "table",
    filters: { status: ["closed"] },
    sort: NEWEST_FIRST,
  }),
  makeView({
    id: "list",
    name: "List",
    layout: "list",
    sort: NEWEST_FIRST,
    hidden: ["dates"],
  }),
]

export function periodFilters(): DatabaseFilter[] {
  return [
    {
      id: "status",
      label: "Status",
      icon: CheckmarkCircle02Icon,
      anyLabel: "Any status",
      options: PERIOD_STATUS_OPTIONS,
    },
  ]
}

export function periodGroups(): DatabaseGroup<Period>[] {
  return [
    {
      id: "status",
      label: "Status",
      icon: CheckmarkCircle02Icon,
      options: PERIOD_STATUS_OPTIONS,
      of: (row) => row.status,
      locked: STATUS_LOCKED,
    },
  ]
}

/** "1 Jan 2026 – 31 Jan 2026". */
export function periodRange(period: Period) {
  return `${formatBusinessDate(period.starts_on)} – ${formatBusinessDate(period.ends_on)}`
}

function periodTile() {
  return (
    <IconTile size="xs">
      <HugeiconsIcon
        icon={Calendar03Icon}
        aria-hidden="true"
        className="size-4"
      />
    </IconTile>
  )
}

function statusText(period: Period) {
  return (
    PERIOD_STATUS_OPTIONS.find((option) => option.value === period.status)
      ?.label ?? ""
  )
}

/** Every Periods column; a period's cells only show. */
export function periodColumns(): DatabaseColumn<Period>[] {
  return [
    {
      id: "name",
      label: "Name",
      icon: Calendar03Icon,
      width: 240,
      title: true,
      sortable: true,
      hint: SAVED,
      type: "text",
      value: (row) => row.name,
      cell: (row, wrapped) => (
        <span className="flex min-w-0 flex-1 items-center gap-2 ps-2">
          {periodTile()}
          <DatabaseTextCell
            title
            value={row.name}
            label="Name"
            wrapped={wrapped}
          />
        </span>
      ),
    },
    {
      id: "dates",
      label: "Dates",
      icon: Calendar01Icon,
      width: 300,
      sortable: true,
      hint: SAVED,
      // Dates as written (YYYY-MM-DD) sort and download in calendar order.
      type: "text",
      compare: (a, b) =>
        a.starts_on.localeCompare(b.starts_on) ||
        a.ends_on.localeCompare(b.ends_on),
      value: (row) => `${row.starts_on} – ${row.ends_on}`,
      preview: periodRange,
      cell: (row, wrapped) => (
        <DatabaseReadCell wrapped={wrapped}>
          {periodRange(row)}
        </DatabaseReadCell>
      ),
    },
    {
      id: "status",
      type: "status",
      options: PERIOD_STATUS_OPTIONS,
      filterValue: (row) => row.status,
      label: "Status",
      icon: CheckmarkCircle02Icon,
      width: 150,
      sortable: true,
      filter: "status",
      group: "status",
      hint: STATUS_LOCKED,
      value: statusText,
      cell: (row, wrapped) => (
        <DatabaseSelectCell
          readOnly
          value={row.status}
          label="Status"
          options={PERIOD_STATUS_OPTIONS}
          wrapped={wrapped}
        />
      ),
    },
  ]
}

/** How a period reads on a list row. */
export function periodFace(period: Period): DatabaseFace {
  return {
    title: period.name,
    leading: periodTile(),
    subtitle: periodRange(period),
  }
}

/** The name screen readers give a row ("Select January, Open"). */
export function periodRowLabel(period: Period) {
  const status = statusText(period)
  return status ? `${period.name}, ${status}` : period.name
}

/**
 * Whether a period passes the view's Status filter: the register's
 * `match`. The shared engine then applies the view's typed rules, the
 * search (by name) and the sort.
 */
export function periodInView(period: Period, view: DatabaseView): boolean {
  const status = view.filters.status?.[0]
  return !status || period.status === status
}
