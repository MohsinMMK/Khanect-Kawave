import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { cleanup, render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import type { ReactNode } from "react"
import { afterEach, describe, expect, it, vi } from "vite-plus/test"

import type { DatabaseColumn } from "@/components/database/database-model"
import type { CatalogBrandRegisterRow } from "@/lib/api-registers"

import { testCatalog, testProduct } from "./catalog-database-test-fixtures"
import {
  CATALOG_READ_ONLY,
  amountOrNull,
  barcodeProblem,
  costProblem,
  priceProblem,
  requiredText,
  type CatalogEditing,
} from "./catalog-editing"
import { catalogItemColumns, catalogItemRows } from "./catalog-item-database"
import {
  catalogProductGroups,
  catalogProductRows,
  catalogProductTree,
  type CatalogProductRow,
} from "./catalog-product-database"
import {
  catalogTreeColumns,
  type CatalogTreeRow,
} from "./catalog-tree-database"

afterEach(cleanup)

const { brands, categories, products, variants } = testCatalog()

function editingSpy(patch: Partial<CatalogEditing> = {}): CatalogEditing {
  return {
    ...CATALOG_READ_ONLY,
    canWrite: true,
    canPrice: true,
    canSetCost: true,
    item: vi.fn(async () => undefined),
    price: vi.fn(async () => undefined),
    product: vi.fn(async () => undefined),
    edition: vi.fn(async () => undefined),
    brand: vi.fn(async () => undefined),
    service: vi.fn(async () => undefined),
    category: vi.fn(async () => undefined),
    ...patch,
  }
}

function showCell<R>(
  columns: readonly DatabaseColumn<R>[],
  id: string,
  row: R
) {
  const column = columns.find((entry) => entry.id === id)
  if (!column) throw new Error(`No ${id} column`)
  const client = new QueryClient()
  const wrap = (node: ReactNode) => (
    <QueryClientProvider client={client}>{node}</QueryClientProvider>
  )
  render(wrap(column.cell(row, false)))
}

describe("catalog cell checks", () => {
  it("refuses a blank name and trims the rest", () => {
    expect(() => requiredText("  ", "A name.")).toThrow("A name.")
    expect(requiredText("  Case ", "A name.")).toBe("Case")
  })

  it("keeps a blank price or cost and refuses zero or words", () => {
    expect(priceProblem("")).toBeNull()
    expect(priceProblem("120")).toBeNull()
    expect(priceProblem("0")).toMatch(/above zero/)
    expect(priceProblem("abc")).toMatch(/above zero/)
    expect(costProblem("")).toBeNull()
    expect(costProblem("-4")).toMatch(/above zero/)
    expect(amountOrNull(" ")).toBeNull()
  })

  it("follows the server's barcode rule", () => {
    expect(barcodeProblem("6291041500213")).toBeNull()
    expect(barcodeProblem("x".repeat(81))).toMatch(/80/)
    expect(barcodeProblem("12\u000734")).toMatch(/Scan it again/)
  })
})

describe("editable item cells", () => {
  const rows = catalogItemRows(products, variants)
  const active = rows.find((row) => row.id === "v-iphone-blue")!
  const archived = rows.find((row) => row.id === "v-iphone-black")!

  it("saves a renamed item, and refuses a blank name", async () => {
    const user = userEvent.setup()
    const editing = editingSpy()
    showCell(catalogItemColumns({ cost: true }, editing), "name", active)
    const field = screen.getByLabelText("Item")
    await user.clear(field)
    await user.type(field, "  {Enter}")
    expect(editing.item).not.toHaveBeenCalled()
    await user.clear(field)
    await user.type(field, "iPhone 16 Blue{Enter}")
    expect(editing.item).toHaveBeenCalledWith("v-iphone-blue", {
      name: "iPhone 16 Blue",
    })
  })

  it("sets the base price, and refuses a price of zero", async () => {
    const user = userEvent.setup()
    const editing = editingSpy()
    showCell(catalogItemColumns({ cost: true }, editing), "price", active)
    const field = screen.getByLabelText("Selling price")
    await user.clear(field)
    await user.type(field, "0{Enter}")
    expect(editing.price).not.toHaveBeenCalled()
    await user.clear(field)
    await user.type(field, "120{Enter}")
    expect(editing.price).toHaveBeenCalledWith(
      "variant",
      "v-iphone-blue",
      "120"
    )
  })

  it("lets only the owner set the cost", () => {
    showCell(
      catalogItemColumns({ cost: true }, editingSpy({ canSetCost: false })),
      "cost",
      active
    )
    expect(screen.queryByRole("textbox")).toBeNull()
  })

  it("keeps an archived item read only", () => {
    showCell(catalogItemColumns({ cost: true }, editingSpy()), "name", archived)
    expect(screen.getByLabelText("Item")).toHaveProperty("readOnly", true)
  })

  it("keeps every cell read only without catalog_write", () => {
    showCell(catalogItemColumns({ cost: true }), "name", active)
    expect(screen.getByLabelText("Item")).toHaveProperty("readOnly", true)
  })
})

describe("catalog product boards", () => {
  const rows = catalogProductRows(products, variants)
  const iphone = rows.find((row) => row.id === "product:p-iphone")!
  const galaxy = rows.find((row) => row.id === "product:p-galaxy")!
  const itemOf = (row: CatalogProductRow) =>
    catalogProductTree().childrenOf(row, 0)?.rows?.[0] as CatalogProductRow

  it("moves a model to another category, or to none", async () => {
    const editing = editingSpy()
    const [, category] = catalogProductGroups(
      brands,
      products,
      categories,
      editing
    )
    await category.move?.(iphone, "")
    expect(editing.product).toHaveBeenCalledWith("p-iphone", {
      category_id: null,
    })
  })

  it("moves a model to a shop brand, never its items or a text brand", async () => {
    const editing = editingSpy()
    const [brand] = catalogProductGroups(brands, products, categories, editing)
    await brand.move?.(galaxy, "b-apple")
    expect(editing.product).toHaveBeenCalledWith("p-galaxy", {
      brand_id: "b-apple",
    })
    // The board turns a throw into the message it shows.
    expect(() => brand.move?.(itemOf(iphone), "b-samsung")).toThrow(
      /items follow it/
    )
    expect(() => brand.move?.(iphone, "brand:generic")).toThrow(/shop's brands/)
  })

  it("offers no moves without catalog_write", () => {
    const [brand, category] = catalogProductGroups(brands, products, categories)
    expect(brand.move).toBeUndefined()
    expect(category.move).toBeUndefined()
  })
})

describe("catalog tree names", () => {
  const brand: CatalogBrandRegisterRow = {
    id: "b-apple",
    name: "Apple",
    has_logo: false,
    is_active: true,
    model_count: 1,
    item_count: 2,
  }
  const row: CatalogTreeRow = { kind: "brand", rowId: "brand:b-apple", brand }

  it("renames a brand from its row", async () => {
    const user = userEvent.setup()
    const editing = editingSpy()
    showCell(catalogTreeColumns({ cost: true }, editing), "name", row)
    const field = screen.getByLabelText("Brand")
    await user.clear(field)
    await user.type(field, "Apple Inc{Enter}")
    expect(editing.brand).toHaveBeenCalledWith("b-apple", { name: "Apple Inc" })
  })

  const edition: CatalogTreeRow = {
    kind: "edition",
    rowId: "edition:p-iphone:t-pro",
    model: {
      ...testProduct({ id: "p-iphone", name: "iPhone 17" }),
      item_count: 1,
      trim_count: 1,
      price_min: null,
      price_max: null,
    } as Extract<CatalogTreeRow, { kind: "edition" }>["model"],
    trim: {
      id: "t-pro",
      product_id: "p-iphone",
      name: "Pro",
      position: 0,
      is_active: true,
    },
    items: [],
  }

  it("renames an edition from its row, and refuses a blank name", async () => {
    const user = userEvent.setup()
    const editing = editingSpy()
    showCell(catalogTreeColumns({ cost: true }, editing), "name", edition)
    const field = screen.getByLabelText("Edition")
    await user.clear(field)
    await user.type(field, "{Enter}")
    expect(editing.edition).not.toHaveBeenCalled()
    await user.type(field, "Pro Max{Enter}")
    expect(editing.edition).toHaveBeenCalledWith("p-iphone", "t-pro", {
      name: "Pro Max",
    })
  })

  it("keeps an archived model's edition read only", () => {
    const editing = editingSpy()
    showCell(catalogTreeColumns({ cost: true }, editing), "name", {
      ...edition,
      model: { ...edition.model, is_active: false },
    })
    for (const field of screen.queryAllByRole("textbox"))
      expect(field).toHaveProperty("readOnly", true)
  })

  it("keeps an archived brand and No brand read only", () => {
    const editing = editingSpy()
    const columns = catalogTreeColumns({ cost: true }, editing)
    showCell(columns, "name", {
      ...row,
      brand: { ...brand, is_active: false },
    })
    showCell(columns, "name", {
      kind: "unbranded",
      rowId: "brand:none",
      count: 2,
    })
    for (const field of screen.queryAllByRole("textbox"))
      expect(field).toHaveProperty("readOnly", true)
  })
})
