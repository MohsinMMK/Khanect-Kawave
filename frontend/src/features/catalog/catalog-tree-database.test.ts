import { describe, expect, it, vi } from "vite-plus/test"

import type {
  CatalogBrandRegisterPage,
  CatalogBrandRegisterRow,
  CatalogModelRegisterRow,
} from "@/lib/api-registers"
import {
  makeView,
  type DatabaseColumn,
} from "@/components/database/database-model"
import type { ProductTrim, Variant } from "@/lib/types"

import {
  catalogModelChildren,
  catalogTree,
  catalogTreeColumns,
  catalogTreeCustomColumns,
  catalogTreeOrderOf,
  catalogTreeQueryOf,
  catalogTreeRecordOf,
  catalogTreeScope,
  catalogTreeStatusOf,
  catalogTreeViewColumns,
  fetchCatalogTreePage,
  type CatalogTreeRow,
} from "./catalog-tree-database"

const brandPage = vi.hoisted(() => ({
  current: undefined as CatalogBrandRegisterPage | undefined,
}))

const requested = vi.hoisted(() => ({ paths: [] as string[] }))

vi.mock("@/lib/http", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/http")>()),
  apiRequest: vi.fn(async (_method: string, path: string) => {
    requested.paths.push(path)
    return brandPage.current
  }),
}))

const apple: CatalogBrandRegisterRow = {
  id: "b-apple",
  name: "Apple",
  has_logo: false,
  is_active: true,
  model_count: 1,
  item_count: 3,
}

const iphone = {
  id: "p-iphone",
  name: "iPhone 15",
  brand: "Apple",
  brand_id: "b-apple",
  brand_name: "Apple",
  brand_has_logo: false,
  category_id: null,
  category_name: null,
  attributes: [],
  notes: "",
  is_active: true,
  created_at: "2026-11-01T00:00:00Z",
  item_count: 3,
  trim_count: 2,
  price_min: null,
  price_max: null,
} as unknown as CatalogModelRegisterRow

function trim(id: string, name: string, position: number): ProductTrim {
  return { id, product_id: iphone.id, name, position, is_active: true }
}

function item(id: string, name: string, extra: Partial<Variant> = {}): Variant {
  return {
    id,
    product_id: iphone.id,
    name,
    sku: `SKU-${id}`,
    barcode: null,
    trim_id: null,
    trim_name: null,
    tracking_mode: "serialized",
    ...extra,
  } as unknown as Variant
}

const trims = [trim("t-max", "Pro Max", 2), trim("t-pro", "Pro", 1)]
const items = [
  item("v-black", "Black 128 GB"),
  item("v-pro", "Pro Blue", { trim_id: "t-pro", trim_name: "Pro" }),
  item("v-max", "Max Gold", {
    trim_id: "t-max",
    trim_name: "Pro Max",
    sku: "MAXGOLD1",
  }),
]

function ids(rows: readonly CatalogTreeRow[]) {
  return rows.map((row) => row.rowId)
}

describe("catalogModelChildren", () => {
  it("lists the editions by position, each with its items, then loose items", () => {
    const rows = catalogModelChildren(iphone, trims, items, "")
    expect(ids(rows)).toEqual([
      "edition:p-iphone:t-pro",
      "edition:p-iphone:t-max",
      "item:v-black",
    ])
    const [pro] = rows
    expect(pro.kind === "edition" && ids(pro.items)).toEqual(["item:v-pro"])
  })

  it("keeps only what an item code finds, with its edition", () => {
    const rows = catalogModelChildren(iphone, trims, items, "maxgold1")
    expect(ids(rows)).toEqual(["edition:p-iphone:t-max"])
    const [max] = rows
    expect(max.kind === "edition" && ids(max.items)).toEqual(["item:v-max"])
  })

  it("keeps an edition whose own name matches, even with no matching item", () => {
    const rows = catalogModelChildren(iphone, trims, [], "pro max")
    expect(ids(rows)).toEqual(["edition:p-iphone:t-max"])
  })
})

describe("catalogTreeRecordOf", () => {
  it("opens a brand, a model's product, an edition's model and an item", () => {
    expect(catalogTreeRecordOf("brand:b-apple")).toEqual({ brand: "b-apple" })
    expect(catalogTreeRecordOf("brand:none")).toBeNull()
    expect(catalogTreeRecordOf("model:p-iphone")).toEqual({
      product: "p-iphone",
    })
    expect(catalogTreeRecordOf("edition:p-iphone:t-pro")).toEqual({
      product: "p-iphone",
    })
    expect(catalogTreeRecordOf("item:v-black")).toEqual({ item: "v-black" })
    expect(catalogTreeRecordOf("other:x")).toBeNull()
  })
})

describe("catalogTree", () => {
  const brandRow: CatalogTreeRow = {
    kind: "brand",
    rowId: "brand:b-apple",
    brand: apple,
  }
  const modelRow: CatalogTreeRow = {
    kind: "model",
    rowId: "model:p-iphone",
    model: iphone,
  }

  it("loads a brand's models and a model's children by branch, keyed by the search", () => {
    const tree = catalogTree({ search: "max" })
    const models = tree.childrenOf(brandRow, 0)
    expect(models?.count).toBe(1)
    expect(models?.load?.queryKey).toContain("max")
    expect(models?.add).toBeUndefined()
    const children = tree.childrenOf(modelRow, 1)
    expect(children?.noun).toEqual(["item", "items"])
    expect(children?.load).toBeDefined()
  })

  it("offers New model, New edition and New item only with adds", () => {
    const adds = { newModel: vi.fn(), newEdition: vi.fn(), newItem: vi.fn() }
    const tree = catalogTree({ search: "", adds })
    expect(
      tree.childrenOf(brandRow, 0)?.add?.map((line) => line.label)
    ).toEqual(["New model"])
    const modelAdds = tree.childrenOf(modelRow, 1)?.add ?? []
    expect(modelAdds.map((line) => line.label)).toEqual([
      "New edition",
      "New item",
    ])
    modelAdds[0].onSelect()
    expect(adds.newEdition).toHaveBeenCalledWith(iphone)
    const [edition] = catalogModelChildren(iphone, trims, items, "")
    const editionAdds = tree.childrenOf(edition, 2)?.add ?? []
    editionAdds[0].onSelect()
    expect(adds.newItem).toHaveBeenCalledWith(
      expect.objectContaining({ model: iphone, trim: trims[1] })
    )
  })

  it("gives an item no children", () => {
    const tree = catalogTree({ search: "" })
    const [, , loose] = catalogModelChildren(iphone, trims, items, "")
    expect(tree.childrenOf(loose, 2)).toBeNull()
  })
})

describe("fetchCatalogTreePage", () => {
  it("ends the last page with No brand when models have no brand", async () => {
    brandPage.current = {
      rows: [apple],
      has_more: false,
      total: 1,
      unbranded_model_count: 2,
    }
    const page = await fetchCatalogTreePage({ search: "" }, 0, 50)
    expect(ids(page.rows)).toEqual(["brand:b-apple", "brand:none"])
    expect(page.total).toBe(2)
  })

  it("leaves No brand off a page that has more after it", async () => {
    brandPage.current = {
      rows: [apple],
      has_more: true,
      total: 60,
      unbranded_model_count: 2,
    }
    const page = await fetchCatalogTreePage({ search: "" }, 0, 1)
    expect(ids(page.rows)).toEqual(["brand:b-apple"])
  })
})

describe("the tree's own properties", () => {
  const [columnsBase] = catalogTreeColumns()
  // A brand property (origin) and a model property (warranty), as the two
  // hooks add them after the built-in columns.
  const origin: DatabaseColumn<CatalogTreeRow> = {
    id: "custom-origin",
    label: "Origin",
    icon: columnsBase.icon,
    width: 160,
    type: "text",
    sortable: true,
    value: () => null,
    cell: () => null,
  }
  const warranty: DatabaseColumn<CatalogTreeRow> = {
    id: "custom-warranty",
    label: "Warranty",
    icon: columnsBase.icon,
    width: 120,
    type: "number",
    sortable: true,
    value: () => null,
    cell: () => null,
  }
  const brandColumns = [...catalogTreeColumns(), origin]
  const columns = [...brandColumns, warranty]
  const custom = catalogTreeCustomColumns(brandColumns, columns)
  const view = (patch: Partial<Parameters<typeof makeView>[0]> = {}) =>
    makeView({ id: "v", name: "All", layout: "table", ...patch })

  it("tells brand properties from model properties", () => {
    expect([...custom.brand]).toEqual(["custom-origin"])
    expect([...custom.model]).toEqual(["custom-warranty"])
  })

  it("sends brand rules and sort to the brands, model ones to the models", () => {
    const entry = view({
      sort: { column: "custom-origin", dir: "desc" },
      rules: [
        { id: "a", column: "custom-origin", op: "contains", value: "japan" },
        { id: "b", column: "custom-warranty", op: "gte", value: 12 },
      ],
    })
    const viewColumns = catalogTreeViewColumns(columns, entry, custom)
    const served = (id: string) =>
      viewColumns.find((column) => column.id === id)?.serverFilter
    expect(served("custom-origin")).toBe(true)
    expect(served("custom-warranty")).toBe(true)
    expect(catalogTreeQueryOf(entry, "max", viewColumns, custom)).toEqual({
      search: "max",
      filters: [{ propertyId: "origin", op: "contains", value: "japan" }],
      sort: { propertyId: "origin", direction: "desc" },
      order: "name_asc",
      status: undefined,
    })
    const scope = catalogTreeScope(entry, viewColumns, custom)
    expect(scope.filters).toEqual([
      { propertyId: "warranty", op: "gte", value: "12" },
    ])
    expect(scope.sort).toBeNull()
    expect(scope.local).toEqual([])
  })

  it("leaves a brand property the server cannot say to the loaded brands", () => {
    const entry = view({
      rules: [
        { id: "a", column: "custom-origin", op: "contains", value: "japan" },
        { id: "c", column: "custom-origin", op: "starts_with", value: "ja" },
        { id: "b", column: "custom-warranty", op: "gte", value: 12 },
      ],
    })
    const viewColumns = catalogTreeViewColumns(columns, entry, custom)
    const served = (id: string) =>
      viewColumns.find((column) => column.id === id)?.serverFilter
    // Origin's rules all stay with the loaded brands; a model property
    // never narrows brand rows.
    expect(served("custom-origin")).toBeFalsy()
    expect(served("custom-warranty")).toBe(true)
    expect(catalogTreeQueryOf(entry, "", viewColumns, custom).filters).toEqual(
      []
    )
    expect(catalogTreeScope(entry, viewColumns, custom).filters).toEqual([
      { propertyId: "warranty", op: "gte", value: "12" },
    ])
  })

  it("gives the built-in tree columns no rules; Name and Items sort", () => {
    const built = catalogTreeColumns()
    expect(built.every((column) => column.noRules === true)).toBe(true)
    expect(
      built.filter((column) => column.sortable).map((column) => column.id)
    ).toEqual(["name", "items"])
    expect(built.find((column) => column.id === "status")?.filter).toBe(
      "status"
    )
  })

  it("orders brands and models by the first Name or Items sort", () => {
    expect(catalogTreeOrderOf(view())).toBe("name_asc")
    expect(
      catalogTreeOrderOf(view({ sort: { column: "items", dir: "desc" } }))
    ).toBe("items_desc")
    expect(
      catalogTreeOrderOf(view({ sort: { column: "name", dir: "desc" } }))
    ).toBe("name_desc")
    // A property sort leaves the built-in order at its default.
    expect(
      catalogTreeOrderOf(
        view({ sort: { column: "custom-origin", dir: "asc" } })
      )
    ).toBe("name_asc")
    const scope = catalogTreeScope(
      view({ sort: { column: "items", dir: "asc" } }),
      columns,
      custom
    )
    expect(scope.order).toBe("items_asc")
  })

  it("reads one Status chip, and keeps both statuses otherwise", () => {
    expect(catalogTreeStatusOf(view())).toBeUndefined()
    expect(
      catalogTreeStatusOf(view({ filters: { status: ["archived"] } }))
    ).toBe("archived")
    expect(catalogTreeStatusOf(view({ filters: { status: ["active"] } }))).toBe(
      "active"
    )
    expect(
      catalogTreeStatusOf(view({ filters: { status: ["active", "archived"] } }))
    ).toBeUndefined()
  })

  it("asks for archived brands in order, without No brand", async () => {
    requested.paths = []
    brandPage.current = {
      rows: [{ ...apple, is_active: false }],
      has_more: false,
      total: 1,
      unbranded_model_count: 2,
    }
    const page = await fetchCatalogTreePage(
      { search: "", order: "items_desc", status: "archived" },
      0,
      50
    )
    expect(ids(page.rows)).toEqual(["brand:b-apple"])
    const params = new URLSearchParams(requested.paths[0].split("?")[1])
    expect(params.get("sort")).toBe("items_desc")
    expect(params.get("status")).toBe("archived")
  })

  it("reloads a brand's models when the order changes", () => {
    const brandRow: CatalogTreeRow = {
      kind: "brand",
      rowId: "brand:b-apple",
      brand: apple,
    }
    const keyOf = (dir: "asc" | "desc") =>
      catalogTree({
        search: "",
        models: catalogTreeScope(
          view({ sort: { column: "name", dir } }),
          columns,
          custom
        ),
      }).childrenOf(brandRow, 0)?.load?.queryKey
    expect(keyOf("asc")).not.toEqual(keyOf("desc"))
  })

  it("asks the endpoint with cp_filter and cp_sort, without No brand", async () => {
    requested.paths = []
    brandPage.current = {
      rows: [apple],
      has_more: false,
      total: 1,
      unbranded_model_count: 2,
    }
    const page = await fetchCatalogTreePage(
      {
        search: "",
        filters: [{ propertyId: "origin", op: "contains", value: "japan" }],
        sort: { propertyId: "origin", direction: "desc" },
      },
      0,
      50
    )
    expect(ids(page.rows)).toEqual(["brand:b-apple"])
    const [path] = requested.paths
    expect(path.startsWith("/api/catalog/brands/register?")).toBe(true)
    const params = new URLSearchParams(path.split("?")[1])
    expect(params.get("cp_filter")).toBe("origin:contains:japan")
    expect(params.get("cp_sort")).toBe("origin:desc")
    expect(params.get("limit")).toBe("50")
  })

  it("reloads a brand's models when a model rule changes", () => {
    const brandRow: CatalogTreeRow = {
      kind: "brand",
      rowId: "brand:b-apple",
      brand: apple,
    }
    const keyOf = (value: number) =>
      catalogTree({
        search: "",
        models: catalogTreeScope(
          view({
            rules: [{ id: "b", column: "custom-warranty", op: "gte", value }],
          }),
          columns,
          custom
        ),
      }).childrenOf(brandRow, 0)?.load?.queryKey
    expect(keyOf(12)).not.toEqual(keyOf(24))
  })
})
