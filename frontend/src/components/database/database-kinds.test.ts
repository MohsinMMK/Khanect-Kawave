import { readFileSync } from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { describe, expect, it } from "vite-plus/test"
import { TextIcon } from "@hugeicons/core-free-icons"

import { CUSTOM_RECORD_KINDS } from "@/lib/custom-properties"

import {
  RECORD_KINDS,
  recordKindColumns,
  startingViews,
} from "./database-kinds"
import { makeView, type DatabaseColumn } from "./database-model"

const here = path.dirname(fileURLToPath(import.meta.url))
const serverSource = readFileSync(
  path.resolve(here, "../../../../backend/src/domain/custom_properties.rs"),
  "utf8"
)

/** The server's `RecordKind` variant for each kind. */
const SERVER_VARIANTS: Record<string, string> = {
  customer: "Customer",
  supplier: "Supplier",
  catalog_item: "CatalogItem",
  catalog_product: "CatalogProduct",
  catalog_brand: "CatalogBrand",
  catalog_category: "CatalogCategory",
  catalog_service: "CatalogService",
  device: "Device",
}

/** The fields `built_in_field_sql` copies, as "kind.field". */
function serverFields(): string[] {
  const start = serverSource.indexOf("fn built_in_field_sql(")
  const end = serverSource.indexOf("\n}\n", start)
  expect(start).toBeGreaterThan(-1)
  const body = serverSource.slice(start, end)
  const fields: string[] = []
  for (const arm of body.matchAll(/\("(\w+)", (\w+)\)( if party_kind)?/g)) {
    const [, field, variant, party] = arm
    const kinds = party
      ? ["customer", "supplier"]
      : Object.keys(SERVER_VARIANTS).filter(
          (kind) => SERVER_VARIANTS[kind] === variant
        )
    for (const kind of kinds) fields.push(`${kind}.${field}`)
  }
  return fields.sort()
}

describe("RECORD_KINDS", () => {
  it("covers every kind that carries properties", () => {
    expect(Object.keys(RECORD_KINDS).sort()).toEqual(
      [...CUSTOM_RECORD_KINDS].sort()
    )
  })

  it("offers Change type on exactly the fields the server copies", () => {
    const shell = Object.entries(RECORD_KINDS)
      .flatMap(([kind, { convertible }]) =>
        Object.values(convertible).map((field) => `${kind}.${field}`)
      )
      .sort()
    expect(shell).toEqual(serverFields())
  })

  it("keeps item codes and prices to their own type", () => {
    expect(serverFields()).not.toContain("catalog_item.code")
    expect(serverFields()).not.toContain("catalog_item.price")
    expect(serverFields()).not.toContain("catalog_service.price")
  })
})

const column = (id: string): DatabaseColumn<{ id: string }> => ({
  id,
  label: id,
  icon: TextIcon,
  width: 160,
  value: () => "",
  cell: () => null,
})

describe("recordKindColumns", () => {
  it("marks only that kind's convertible columns, with the server's field", () => {
    const columns = recordKindColumns("customer", [
      { ...column("name"), title: true },
      column("group"),
      column("sku"),
    ])
    expect(columns.map((each) => each.copy)).toEqual([
      undefined,
      { kind: "customer", field: "group" },
      undefined,
    ])
  })

  it("gives every other built-in column the reason its type stays", () => {
    const columns = recordKindColumns("catalog_item", [
      { ...column("name"), title: true },
      column("sku"),
      column("barcode"),
      column("weight"),
    ])
    expect(columns.map((each) => each.typeLock)).toEqual([
      "Every record needs a name, so it stays text.",
      "Item codes identify items on documents and scans, so they keep their type.",
      undefined,
      "Documents and reports read this field, so it keeps its type.",
    ])
  })
})

describe("startingViews", () => {
  const defaults = [
    makeView({
      id: "all",
      name: "All customers",
      layout: "table",
      hidden: ["notes"],
    }),
    makeView({ id: "board", name: "Board", layout: "board" }),
  ]
  const key = RECORD_KINDS.customer.views

  it("keeps the page's views for a shop set up before the empty start", () => {
    expect(startingViews(key, defaults, false)).toBe(defaults)
  })

  it("hides every built-in column but the name in a shop that starts empty", () => {
    const empty = startingViews(key, defaults, true)
    for (const view of empty)
      expect([...view.hidden].sort()).toEqual(
        [...RECORD_KINDS.customer.builtIn].sort()
      )
    expect(empty.map((view) => view.id)).toEqual(["all", "board"])
    // One list per page views, so every place shares the register's store.
    expect(startingViews(key, defaults, true)).toBe(empty)
  })

  it("leaves registers that are not records as the page set them", () => {
    expect(startingViews("kawave.invoices.views.v1", defaults, true)).toBe(
      defaults
    )
  })
})
