import { describe, expect, it } from "vite-plus/test"

import { clientViewRows } from "@/components/database/database-engine"
import {
  makeView,
  type DatabaseView,
} from "@/components/database/database-model"
import type { ReorderSuggestion } from "@/lib/types"

import {
  DEFAULT_REORDER_PLANNING_VIEWS,
  REORDER_PLANNING_VIEWS_STORAGE_KEY,
  reorderCanPlan,
  reorderPlanningColumns,
  reorderPlanningFace,
  reorderPlanningFilters,
  reorderPlanningGroups,
  reorderPlanningInView,
  reorderPlanningSearchText,
  reorderSuggestedText,
  reorderSupplierOptions,
  reorderSupplierText,
} from "./reorder-planning-database"

function view(
  filters: Record<string, string[]> = {},
  sort: { column: string; dir: "asc" | "desc" } | null = null
) {
  return makeView({ id: "v", name: "View", layout: "table", filters, sort })
}

function rule(overrides: Partial<ReorderSuggestion> = {}): ReorderSuggestion {
  return {
    variant_id: "var-1",
    product_name: "Phone case",
    variant_name: "Black",
    sku: "CASE-BLK",
    base_unit_symbol: "pc",
    active_pack_version_id: null,
    active_pack_name: null,
    active_pack_symbol: null,
    active_pack_stock_numerator: null,
    active_pack_stock_denominator: null,
    suggested_transaction_quantity: null,
    reorder_point: "5",
    target_quantity: "20",
    on_hand: "2",
    outstanding_quantity: "0",
    inventory_position: "2",
    suggested_quantity: "18",
    needs_reorder: true,
    item_eligible: true,
    item_unavailable_reason: null,
    preferred_supplier_id: "sup-1",
    preferred_supplier_name: "Gulf Phones",
    preferred_supplier_active: true,
    preferred_supplier_eligible: true,
    ...overrides,
  }
}

/** The rows the page shows: its chips and search on the shared engine. */
function reorderPlanningRowsOf(
  rows: readonly ReorderSuggestion[],
  shown: DatabaseView,
  search: string
) {
  return clientViewRows(rows, reorderPlanningColumns(), shown, {
    search,
    match: reorderPlanningInView,
    searchText: reorderPlanningSearchText,
  })
}

const ROWS = [
  rule(),
  rule({
    variant_id: "var-2",
    variant_name: "Clear",
    sku: "CASE-CLR",
    needs_reorder: false,
    suggested_quantity: "0",
    preferred_supplier_id: null,
    preferred_supplier_name: null,
  }),
  rule({
    variant_id: "var-3",
    product_name: "Charger",
    variant_name: "20W",
    sku: "CHG-20",
    suggested_quantity: "40",
    preferred_supplier_id: "sup-2",
    preferred_supplier_name: "Doha Wholesale",
  }),
]

describe("default reorder planning views", () => {
  it("keeps views under a versioned key of their own", () => {
    expect(REORDER_PLANNING_VIEWS_STORAGE_KEY).toBe(
      "kawave.reorder-planning.views.v1"
    )
  })

  it("starts with every rule, the rules to act on, and a list", () => {
    expect(
      DEFAULT_REORDER_PLANNING_VIEWS.map((item) => [item.id, item.layout])
    ).toEqual([
      ["all", "table"],
      ["reorder", "table"],
      ["list", "list"],
    ])
    const reorder = DEFAULT_REORDER_PLANNING_VIEWS[1]
    expect(
      reorderPlanningRowsOf(ROWS, reorder, "").map((row) => row.variant_id)
    ).toEqual(["var-1", "var-3"])
  })
})

describe("reorder planning rows", () => {
  it("keeps the server's order when nothing sorts", () => {
    expect(
      reorderPlanningRowsOf(ROWS, view(), "").map((row) => row.variant_id)
    ).toEqual(["var-1", "var-2", "var-3"])
  })

  it("filters by supplier, including rules with none", () => {
    expect(
      reorderPlanningRowsOf(ROWS, view({ supplier: ["sup-2"] }), "").map(
        (row) => row.variant_id
      )
    ).toEqual(["var-3"])
    expect(
      reorderPlanningRowsOf(ROWS, view({ supplier: ["none"] }), "").map(
        (row) => row.variant_id
      )
    ).toEqual(["var-2"])
  })

  it("searches item, code and supplier", () => {
    expect(
      reorderPlanningRowsOf(ROWS, view(), "chg").map((row) => row.variant_id)
    ).toEqual(["var-3"])
    expect(
      reorderPlanningRowsOf(ROWS, view(), "doha").map((row) => row.variant_id)
    ).toEqual(["var-3"])
  })

  it("filters the Need column's rules by need, not by its label", () => {
    const rules = makeView({
      id: "v",
      name: "View",
      layout: "table",
      rules: [{ id: "r", column: "need", op: "any_of", value: ["enough"] }],
    })
    expect(
      reorderPlanningRowsOf(ROWS, rules, "").map((row) => row.variant_id)
    ).toEqual(["var-2"])
  })

  it("sorts quantities as numbers", () => {
    expect(
      reorderPlanningRowsOf(
        ROWS,
        view({}, { column: "suggested", dir: "desc" }),
        ""
      ).map((row) => row.variant_id)
    ).toEqual(["var-3", "var-1", "var-2"])
  })
})

describe("reorder planning words", () => {
  it("reads the supplier and suggestion as the old table did", () => {
    expect(reorderSupplierText(rule())).toBe("Gulf Phones")
    expect(
      reorderSupplierText(rule({ preferred_supplier_eligible: false }))
    ).toBe("Gulf Phones · unavailable")
    expect(
      reorderSupplierText(
        rule({ preferred_supplier_id: null, preferred_supplier_name: null })
      )
    ).toBe("No preferred supplier")
    expect(
      reorderSuggestedText(
        rule({ suggested_transaction_quantity: "2", active_pack_symbol: "box" })
      )
    ).toBe("18 · 2 box")
  })

  it("offers Plan order only on an eligible item that needs it", () => {
    expect(reorderCanPlan(rule())).toBe(true)
    expect(reorderCanPlan(rule({ needs_reorder: false }))).toBe(false)
    expect(reorderCanPlan(rule({ item_eligible: false }))).toBe(false)
  })

  it("lists the named suppliers, then No preferred supplier", () => {
    expect(reorderSupplierOptions(ROWS)).toEqual([
      { value: "sup-2", label: "Doha Wholesale" },
      { value: "sup-1", label: "Gulf Phones" },
      { value: "none", label: "No preferred supplier" },
    ])
  })

  it("shows why an item cannot be ordered on its card", () => {
    expect(
      reorderPlanningFace(
        rule({ item_eligible: false, item_unavailable_reason: "Archived" })
      )
    ).toMatchObject({ subtitle: "Archived", muted: true })
  })
})

describe("reorder planning columns, filters and board", () => {
  it("keeps every old column", () => {
    const ids = reorderPlanningColumns().map((column) => column.id)
    for (const id of [
      "item",
      "on-hand",
      "outstanding",
      "position",
      "threshold",
      "suggested",
      "supplier",
    ])
      expect(ids).toContain(id)
  })

  it("filters by Need and Supplier and locks the Need board", () => {
    expect(reorderPlanningFilters([]).map((filter) => filter.id)).toEqual([
      "need",
      "supplier",
    ])
    const [need] = reorderPlanningGroups()
    expect(need.move).toBeUndefined()
    expect(need.locked).toBeTruthy()
    expect(need.of(rule())).toBe("reorder")
  })
})
