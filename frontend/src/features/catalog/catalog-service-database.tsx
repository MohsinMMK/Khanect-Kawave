import {
  Money03Icon,
  Note01Icon,
  Wrench01Icon,
} from "@hugeicons/core-free-icons"

import {
  DatabaseNumberCell,
  DatabaseReadCell,
  DatabaseTextCell,
} from "@/components/database/database-cells"
import type { DatabaseFace } from "@/components/database/database-layouts"
import {
  copyAs,
  makeView,
  type DatabaseColumn,
  type DatabaseFilter,
  type DatabaseGroup,
  type DatabaseView,
} from "@/components/database/database-model"
import { MoneyText } from "@/components/money-text"
import { formatMoney } from "@/lib/money"
import type { Service } from "@/lib/types"

import { customColumnsText } from "@/components/database/database-custom-query"
import {
  catalogStatusColumn,
  catalogStatusFilter,
  catalogStatusGroup,
  chosenCatalogStatus,
  matchesCatalogStatus,
} from "./catalog-database-parts"
import { CatalogDatabaseIconTile } from "./catalog-database-tiles"
import {
  CATALOG_READ_ONLY,
  priceProblem,
  requiredText,
  type CatalogEditing,
} from "./catalog-editing"
import { SERVICE_SORT } from "./catalog-register-model"

/*
 * The Services register as a shared database (DESIGN.md "Database views"):
 * one row per service fee. The list loads whole, so the shared engine
 * filters, searches and sorts it in the browser (`catalogServiceMatch`,
 * `catalogServiceSearchText`, the typed columns). For people who may
 * change the catalog, an active service's name, notes and (for the owner
 * selling price save from their cells; status changes on the record.
 */

export const CATALOG_SERVICE_VIEWS_STORAGE_KEY =
  "kawave.catalog.services.views.v1"

export type CatalogServiceRow = Service

export function catalogServiceRowId(row: CatalogServiceRow) {
  return row.id
}

/** The services by name: the order a view without a sort keeps. */
export function catalogServiceRows(
  services: readonly Service[]
): CatalogServiceRow[] {
  return [...services].sort(SERVICE_SORT.name)
}

export const DEFAULT_CATALOG_SERVICE_VIEWS: readonly DatabaseView[] = [
  makeView({ id: "all", name: "All services", layout: "table" }),
  makeView({ id: "list", name: "List", layout: "list", hidden: ["notes"] }),
]

/** The view's older Status chip, as the old register read it. */
export function catalogServiceMatch(
  row: CatalogServiceRow,
  view: DatabaseView
): boolean {
  return matchesCatalogStatus(row.is_active, chosenCatalogStatus(view.filters))
}

/** The search reads a service's name, notes and the shop's own properties. */
export function catalogServiceSearchText(
  columns: readonly DatabaseColumn<CatalogServiceRow>[]
): (row: CatalogServiceRow) => string {
  return (row) =>
    [row.name, row.notes, customColumnsText(columns, row)]
      .filter(Boolean)
      .join(" ")
}

export function catalogServiceFilters(): DatabaseFilter[] {
  return [catalogStatusFilter("inactive")]
}

export function catalogServiceGroups(): DatabaseGroup<CatalogServiceRow>[] {
  return [catalogStatusGroup("inactive", (row) => row.is_active)]
}

function serviceTile() {
  return <CatalogDatabaseIconTile icon={Wrench01Icon} />
}

function servicePrice(row: CatalogServiceRow): number | null {
  const price = Number(row.base_selling_price)
  return row.base_selling_price && Number.isFinite(price) && price > 0
    ? price
    : null
}

function priceShown(row: CatalogServiceRow) {
  return row.base_selling_price ? (
    <MoneyText value={row.base_selling_price} />
  ) : (
    <span className="text-muted-foreground">Manual</span>
  )
}

/** Service, Selling price, Notes and Status, as the old register; each only shows. */
export function catalogServiceColumns(
  editing: CatalogEditing = CATALOG_READ_ONLY
): DatabaseColumn<CatalogServiceRow>[] {
  const editable = (row: CatalogServiceRow) => editing.canWrite && row.is_active
  return copyAs(
    "catalog_service",
    [
      {
        id: "name",
        label: "Service",
        icon: Wrench01Icon,
        width: 240,
        title: true,
        type: "text",
        sortable: true,
        value: (row) => row.name,
        cell: (row, wrapped) => (
          <span className="flex min-w-0 flex-1 items-center gap-2 ps-2">
            {serviceTile()}
            <DatabaseTextCell
              title
              value={row.name}
              label="Service"
              wrapped={wrapped}
              onSave={
                editable(row)
                  ? (value) =>
                      editing.service(row.id, {
                        name: requiredText(value, "A service needs a name."),
                      })
                  : undefined
              }
            />
          </span>
        ),
      },
      {
        id: "price",
        label: "Selling price",
        icon: Money03Icon,
        width: 150,
        type: "money",
        numeric: true,
        money: true,
        sortable: true,
        format: (value) => formatMoney(String(value)),
        value: servicePrice,
        preview: priceShown,
        cell: (row) =>
          editable(row) && editing.canPrice ? (
            <DatabaseNumberCell
              value={row.base_selling_price ?? ""}
              label="Selling price"
              placeholder="Manual"
              format={(value) => <MoneyText value={value} />}
              check={priceProblem}
              onSave={(value) => editing.price("service", row.id, value)}
            />
          ) : (
            <DatabaseReadCell numeric>{priceShown(row)}</DatabaseReadCell>
          ),
      },
      {
        id: "notes",
        label: "Notes",
        icon: Note01Icon,
        width: 260,
        type: "text",
        sortable: true,
        value: (row) => row.notes,
        cell: (row, wrapped) => (
          <DatabaseTextCell
            value={row.notes ?? ""}
            label="Notes"
            wrapped={wrapped}
            onSave={
              editable(row)
                ? (value) => editing.service(row.id, { notes: value })
                : undefined
            }
          />
        ),
      },
      catalogStatusColumn(
        "inactive",
        (row: CatalogServiceRow) => row.is_active
      ),
    ],
    SERVICE_COPY_FIELDS
  )
}

/**
 * The built-in columns the owner may turn into the shop's own service
 * properties (Change type), by the server's field name.
 */
const SERVICE_COPY_FIELDS: Record<string, string> = {
  price: "price",
  notes: "notes",
}

export function catalogServiceMuted(row: CatalogServiceRow) {
  return !row.is_active
}

export function catalogServiceFace(row: CatalogServiceRow): DatabaseFace {
  return {
    title: row.name,
    leading: serviceTile(),
    subtitle: row.base_selling_price
      ? formatMoney(row.base_selling_price)
      : "Manual",
    muted: catalogServiceMuted(row),
  }
}

export function catalogServiceRowLabel(row: CatalogServiceRow) {
  return row.name
}
