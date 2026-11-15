import { describe, expect, it } from "vite-plus/test"

import { clientViewRows } from "@/components/database/database-engine"
import { makeView } from "@/components/database/database-model"

import { testService } from "./catalog-database-test-fixtures"
import {
  CATALOG_SERVICE_VIEWS_STORAGE_KEY,
  DEFAULT_CATALOG_SERVICE_VIEWS,
  catalogServiceColumns,
  catalogServiceFace,
  catalogServiceFilters,
  catalogServiceMatch,
  catalogServiceMuted,
  catalogServiceRows,
  catalogServiceSearchText,
  type CatalogServiceRow,
} from "./catalog-service-database"

const services = [
  testService({
    id: "s-screen",
    name: "Screen repair",
    base_selling_price: "250.00",
  }),
  testService({
    id: "s-diag",
    name: "Diagnosis",
    notes: "Waived when repaired",
  }),
  testService({
    id: "s-data",
    name: "Data transfer",
    base_selling_price: "50.00",
    is_active: false,
  }),
]
const rows = catalogServiceRows(services)
const view = (patch: Partial<Parameters<typeof makeView>[0]> = {}) =>
  makeView({ id: "v", name: "All", layout: "table", ...patch })
const ids = (list: readonly CatalogServiceRow[]) => list.map((row) => row.id)
const rowOf = (id: string) => rows.find((row) => row.id === id)!
const columns = catalogServiceColumns()
/** The register's rows for a view, as the engine shows them. */
const shown = (
  list: readonly CatalogServiceRow[],
  entry: ReturnType<typeof view>,
  search: string
) =>
  clientViewRows(list, columns, entry, {
    search,
    match: catalogServiceMatch,
    searchText: catalogServiceSearchText(columns),
    today: "2026-11-14",
  })

describe("catalog services on the engine", () => {
  it("orders by name when nothing sorts the view", () => {
    expect(ids(shown(rows, view(), ""))).toEqual([
      "s-data",
      "s-diag",
      "s-screen",
    ])
  })

  it("sorts by selling price, a manual price last either way", () => {
    expect(
      ids(shown(rows, view({ sort: { column: "price", dir: "asc" } }), ""))
    ).toEqual(["s-data", "s-screen", "s-diag"])
    expect(
      ids(shown(rows, view({ sort: { column: "price", dir: "desc" } }), ""))
    ).toEqual(["s-screen", "s-data", "s-diag"])
  })

  it("filters by a typed rule", () => {
    expect(
      ids(
        shown(
          rows,
          view({ rules: [{ id: "r", column: "price", op: "empty" }] }),
          ""
        )
      )
    ).toEqual(["s-diag"])
  })

  it("filters by status and searches the name or notes", () => {
    expect(
      ids(shown(rows, view({ filters: { status: ["archived"] } }), ""))
    ).toEqual(["s-data"])
    expect(ids(shown(rows, view(), "waived"))).toEqual(["s-diag"])
  })
})

describe("catalog service definition", () => {
  it("keeps the old register's columns and filter", () => {
    expect(CATALOG_SERVICE_VIEWS_STORAGE_KEY).toBe(
      "kawave.catalog.services.views.v1"
    )
    expect(catalogServiceColumns().map((column) => column.id)).toEqual([
      "name",
      "price",
      "notes",
      "status",
    ])
    expect(catalogServiceFilters()[0].options[1].label).toBe("Inactive")
  })

  it("reads a manual price as Manual and mutes inactive services", () => {
    expect(catalogServiceFace(rowOf("s-diag")).subtitle).toBe("Manual")
    expect(
      catalogServiceColumns()
        .find((column) => column.id === "price")
        ?.value(rowOf("s-diag"))
    ).toBeNull()
    expect(catalogServiceMuted(rowOf("s-data"))).toBe(true)
  })

  it("hides only columns that exist", () => {
    const columnIds = new Set(
      catalogServiceColumns().map((column) => column.id)
    )
    for (const entry of DEFAULT_CATALOG_SERVICE_VIEWS)
      for (const hidden of entry.hidden)
        expect(columnIds.has(hidden)).toBe(true)
  })
})
