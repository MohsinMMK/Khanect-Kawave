import { HugeiconsIcon } from "@hugeicons/react"
import {
  Clock01Icon,
  Invoice01Icon,
  Money03Icon,
  PackageIcon,
  Tag01Icon,
  UserIcon,
  UserCircleIcon,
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
  type DatabaseView,
} from "@/components/database/database-model"
import { IconTile } from "@/components/icon-tile"
import { MoneyText } from "@/components/money-text"
import type { InvoiceDraftSummary } from "@/lib/invoice-drafts"
import { formatMoney } from "@/lib/money"
import { formatShop } from "@/lib/shop-time"

/*
 * Open invoice drafts as a shared database (DESIGN.md "Database views").
 * Drafts come from their own cursor route, newest save first, with their
 * own row type, so they are a register of their own beside Invoices
 * rather than a view of it. The server searches and can narrow to the
 * viewer's own drafts; it does not sort, so no column sorts. A draft is
 * changed only in the invoice editor, so every cell only shows.
 */

type Row = InvoiceDraftSummary

export const INVOICE_DRAFT_VIEWS_STORAGE_KEY = "kawave.invoice-drafts.views.v1"

export const DEFAULT_INVOICE_DRAFT_VIEWS: readonly DatabaseView[] = [
  makeView({ id: "all", name: "All drafts", layout: "table" }),
  makeView({
    id: "list",
    name: "List",
    layout: "list",
    hidden: ["reference", "lines", "created-by"],
  }),
]

/** The customer a draft is for, or the walk-in wording. */
export function draftPartyName(row: Row): string {
  return row.party_name ?? "Walk-in customer"
}

export function invoiceDraftFilters(): DatabaseFilter[] {
  return [
    {
      id: "created",
      label: "Created by",
      icon: UserCircleIcon,
      anyLabel: "Anyone",
      options: [{ value: "mine", label: "Me" }],
    },
  ]
}

/** Whether a view asks the server for the viewer's own drafts only. */
export function invoiceDraftMineOf(view: DatabaseView): boolean {
  return view.filters.created?.[0] === "mine"
}

/** `hideOnPhones` gives a phone's narrow title column to the name. */
function draftTile(hideOnPhones = false) {
  return (
    <IconTile size="xs" className={hideOnPhones ? "max-md:hidden" : undefined}>
      <HugeiconsIcon
        icon={Invoice01Icon}
        aria-hidden="true"
        className="size-4"
      />
    </IconTile>
  )
}

/** Every drafts column; each only shows. */
export function invoiceDraftColumns(): DatabaseColumn<Row>[] {
  return [
    {
      id: "customer",
      label: "Customer",
      icon: UserIcon,
      width: 240,
      title: true,
      type: "text",
      value: draftPartyName,
      cell: (row, wrapped) => (
        <span className="flex min-w-0 flex-1 items-center gap-2 ps-2">
          {draftTile(true)}
          <DatabaseTextCell
            title
            value={draftPartyName(row)}
            label="Customer"
            wrapped={wrapped}
          />
        </span>
      ),
    },
    {
      id: "reference",
      label: "Customer reference",
      icon: Tag01Icon,
      width: 180,
      type: "text",
      value: (row) => row.customer_reference,
      cell: (row, wrapped) => (
        <DatabaseReadCell wrapped={wrapped}>
          {row.customer_reference ? <bdi>{row.customer_reference}</bdi> : null}
        </DatabaseReadCell>
      ),
    },
    {
      id: "lines",
      label: "Items",
      icon: PackageIcon,
      width: 100,
      type: "quantity",
      numeric: true,
      value: (row) => row.line_count,
      cell: (row) => (
        <DatabaseReadCell numeric>{row.line_count}</DatabaseReadCell>
      ),
    },
    {
      id: "gross",
      label: "Estimated total",
      icon: Money03Icon,
      width: 160,
      type: "money",
      numeric: true,
      money: true,
      format: (value) => formatMoney(String(value)),
      value: (row) =>
        row.estimated_gross === null ? null : Number(row.estimated_gross),
      preview: (row) =>
        row.estimated_gross ? (
          <MoneyText value={row.estimated_gross} />
        ) : (
          "Incomplete"
        ),
      cell: (row) => (
        <DatabaseReadCell numeric>
          {row.estimated_gross ? (
            <MoneyText value={row.estimated_gross} />
          ) : (
            <span className="text-muted-foreground">Incomplete</span>
          )}
        </DatabaseReadCell>
      ),
    },
    {
      id: "created-by",
      label: "Created by",
      icon: UserCircleIcon,
      width: 160,
      type: "text",
      value: (row) => row.created_by_name,
      cell: (row, wrapped) => (
        <DatabaseReadCell wrapped={wrapped}>
          {row.created_by_name ?? ""}
        </DatabaseReadCell>
      ),
    },
    {
      id: "updated",
      label: "Updated",
      icon: Clock01Icon,
      width: 180,
      type: "date",
      value: (row) => row.updated_at,
      preview: (row) => formatShop(row.updated_at),
      cell: (row) => (
        <DatabaseReadCell>
          <time dateTime={row.updated_at}>{formatShop(row.updated_at)}</time>
        </DatabaseReadCell>
      ),
    },
  ]
}

/** How a draft reads on a list row. */
export function invoiceDraftFace(row: Row): DatabaseFace {
  return {
    title: draftPartyName(row),
    leading: draftTile(),
    subtitle: row.customer_reference ?? formatShop(row.updated_at),
  }
}

/** The name screen readers give a row ("Maya Stores, PO-77"). */
export function invoiceDraftRowLabel(row: Row) {
  return row.customer_reference
    ? `${draftPartyName(row)}, ${row.customer_reference}`
    : draftPartyName(row)
}
