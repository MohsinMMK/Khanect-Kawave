import { describe, expect, it } from "vite-plus/test"

import {
  databaseExportColumns,
  makeView,
} from "@/components/database/database-model"
import type { PurchaseOrderSummary } from "@/lib/types"

import {
  DEFAULT_PURCHASE_ORDER_VIEWS,
  PURCHASE_ORDER_VIEWS_STORAGE_KEY,
  purchaseOrderColumns,
  purchaseOrderEmptyWords,
  purchaseOrderFace,
  purchaseOrderFilters,
  purchaseOrderGroups,
  purchaseOrderLaneQueryOf,
  purchaseOrderLegacyRequest,
  purchaseOrderQueryOf,
  purchaseOrderRowLabel,
  purchaseOrderRowMatches,
  purchaseOrderSortFromSearch,
  purchaseOrderSortOf,
  purchaseOrderSupplierOptions,
} from "./purchase-order-database"

function view(
  filters: Record<string, string[]> = {},
  sort: { column: string; dir: "asc" | "desc" } | null = null
) {
  return makeView({ id: "v", name: "View", layout: "table", filters, sort })
}

function viewById(id: string) {
  const found = DEFAULT_PURCHASE_ORDER_VIEWS.find((item) => item.id === id)
  if (!found) throw new Error(`No default view ${id}`)
  return found
}

function order(
  overrides: Partial<PurchaseOrderSummary> = {}
): PurchaseOrderSummary {
  return {
    id: "po-1",
    order_number: "PO-000012",
    supplier_id: "sup-1",
    supplier_name: "Gulf Phones",
    supplier_reference: "GP-77",
    status: "confirmed",
    version: 3,
    total: "1250.50",
    line_count: 4,
    receipt_status: "partially_received",
    updated_at: "2026-11-03T06:00:00Z",
    ...overrides,
  }
}

describe("default purchase order views", () => {
  it("keeps views under a versioned key of their own", () => {
    expect(PURCHASE_ORDER_VIEWS_STORAGE_KEY).toBe(
      "kawave.purchase-orders.views.v1"
    )
  })

  it("mirrors the old default tabs, then List and a Status board", () => {
    expect(
      DEFAULT_PURCHASE_ORDER_VIEWS.map((item) => [
        item.id,
        item.name,
        item.layout,
      ])
    ).toEqual([
      ["all", "All orders", "table"],
      ["draft", "Drafts", "table"],
      ["confirmed", "Confirmed", "table"],
      ["received", "Received", "table"],
      ["list", "List", "list"],
      ["board", "Board", "board"],
    ])
    expect(viewById("board").group).toBe("status")
    expect(viewById("all").hidden).toEqual(["reference"])
  })

  it("asks the server for each tab's old status", () => {
    expect(purchaseOrderQueryOf(viewById("all"), "").status).toBeUndefined()
    expect(purchaseOrderQueryOf(viewById("draft"), "").status).toBe("draft")
    expect(purchaseOrderQueryOf(viewById("confirmed"), "").status).toBe(
      "confirmed"
    )
    expect(purchaseOrderQueryOf(viewById("received"), "").status).toBe(
      "received"
    )
  })
})

describe("purchase order server query", () => {
  it("builds the old register's filter: last changed first, no search", () => {
    expect(purchaseOrderQueryOf(view(), "")).toEqual({
      status: undefined,
      supplier_id: undefined,
      search: undefined,
      sort: "updated_desc",
    })
  })

  it("passes the status, supplier, trimmed search and sort", () => {
    expect(
      purchaseOrderQueryOf(
        view(
          { status: ["partial"], supplier: ["sup-9"] },
          { column: "total", dir: "asc" }
        ),
        "  GP-77 "
      )
    ).toEqual({
      status: "partial",
      supplier_id: "sup-9",
      search: "GP-77",
      sort: "total_asc",
    })
  })

  it("asks for the one status a Status rule leaves", () => {
    const ruled = (value: string[]) =>
      makeView({
        id: "v",
        name: "View",
        layout: "table",
        rules: [{ id: "r1", column: "status", op: "any_of", value }],
      })
    expect(purchaseOrderQueryOf(ruled(["cancelled"]), "").status).toBe(
      "cancelled"
    )
    // Two statuses are more than the query says: the rows are tested.
    expect(
      purchaseOrderQueryOf(ruled(["draft", "cancelled"]), "").status
    ).toBeUndefined()
  })

  it("ignores a status the server does not know", () => {
    expect(
      purchaseOrderQueryOf(view({ status: ["archived"] }), "").status
    ).toBeUndefined()
  })

  it("sorts by the server's keys and falls back to last changed", () => {
    expect(purchaseOrderSortOf({ column: "order", dir: "asc" })).toBe(
      "number_asc"
    )
    expect(purchaseOrderSortOf({ column: "supplier", dir: "desc" })).toBe(
      "supplier_desc"
    )
    expect(purchaseOrderSortOf({ column: "updated", dir: "asc" })).toBe(
      "updated_asc"
    )
    expect(purchaseOrderSortOf({ column: "lines", dir: "asc" })).toBe(
      "updated_desc"
    )
    expect(purchaseOrderSortOf(null)).toBe("updated_desc")
  })

  it("only offers sort on the columns the server sorts", () => {
    expect(
      purchaseOrderColumns()
        .filter((column) => column.sortable)
        .map((column) => column.id)
    ).toEqual(["order", "supplier", "updated", "total"])
  })
})

describe("purchase order board lanes", () => {
  const base = purchaseOrderQueryOf(view(), "")

  it("asks each lane for its own status when no status is chosen", () => {
    expect(purchaseOrderLaneQueryOf(base, "draft")?.status).toBe("draft")
    expect(purchaseOrderLaneQueryOf(base, "confirmed")?.status).toBe(
      "confirmed"
    )
    expect(purchaseOrderLaneQueryOf(base, "cancelled")?.status).toBe(
      "cancelled"
    )
  })

  it("keeps only the chosen status's lane", () => {
    const drafts = { ...base, status: "draft" as const }
    expect(purchaseOrderLaneQueryOf(drafts, "draft")).toEqual(drafts)
    expect(purchaseOrderLaneQueryOf(drafts, "confirmed")).toBeNull()
  })

  it("puts partly received and received orders in the Confirmed lane", () => {
    const partial = { ...base, status: "partial" as const }
    expect(purchaseOrderLaneQueryOf(partial, "confirmed")).toEqual(partial)
    expect(purchaseOrderLaneQueryOf(partial, "draft")).toBeNull()
    expect(purchaseOrderLaneQueryOf(partial, "cancelled")).toBeNull()
  })

  it("has a locked Status board with the three order statuses", () => {
    const [status] = purchaseOrderGroups()
    expect(status.id).toBe("status")
    expect(status.move).toBeUndefined()
    expect(status.locked).toBeTruthy()
    expect(status.options.map((option) => option.value)).toEqual([
      "draft",
      "confirmed",
      "cancelled",
    ])
    expect(status.of(order({ status: "draft" }))).toBe("draft")
  })
})

describe("purchase order filters", () => {
  it("offers Status and Supplier, one choice each", () => {
    const filters = purchaseOrderFilters([{ value: "sup-1", label: "Gulf" }])
    expect(filters.map((filter) => filter.id)).toEqual(["status", "supplier"])
    expect(filters.every((filter) => !filter.multiple)).toBe(true)
    expect(filters[0].options.map((option) => option.value)).toEqual([
      "draft",
      "confirmed",
      "partial",
      "received",
      "cancelled",
    ])
    expect(filters[1].anyLabel).toBe("All suppliers")
  })

  it("lists every supplier plus suppliers named on loaded orders", () => {
    expect(
      purchaseOrderSupplierOptions(
        [
          { id: "sup-2", display_name: "zahra Trading", is_supplier: true },
          { id: "cus-1", display_name: "A Customer", is_supplier: false },
        ],
        [
          { supplier_id: "sup-1", supplier_name: "Gulf Phones" },
          { supplier_id: "sup-2", supplier_name: "Old name" },
        ]
      )
    ).toEqual([
      { value: "sup-1", label: "Gulf Phones" },
      { value: "sup-2", label: "zahra Trading" },
    ])
  })

  it("matches a row against the query's status and supplier", () => {
    const partial = purchaseOrderRowMatches({
      status: "partial",
      sort: "updated_desc",
    })
    expect(partial(order())).toBe(true)
    expect(partial(order({ receipt_status: "fully_received" }))).toBe(false)
    const confirmed = purchaseOrderRowMatches({
      status: "confirmed",
      supplier_id: "sup-2",
      sort: "updated_desc",
    })
    expect(confirmed(order())).toBe(false)
    expect(confirmed(order({ supplier_id: "sup-2" }))).toBe(true)
  })
})

describe("old purchase order links", () => {
  it("asks for nothing without old params", () => {
    expect(purchaseOrderLegacyRequest({})).toBeUndefined()
  })

  it("opens a status's own view", () => {
    expect(purchaseOrderLegacyRequest({ status: "draft" })).toEqual({
      view: "draft",
      filters: {},
      sort: null,
    })
  })

  it("filters All orders for a status without a view of its own", () => {
    expect(
      purchaseOrderLegacyRequest({
        status: "cancelled",
        supplier: "sup-1",
        sort: "number_asc",
        page: 3,
      })
    ).toEqual({
      view: "all",
      filters: { status: ["cancelled"], supplier: ["sup-1"] },
      sort: { column: "order", dir: "asc" },
    })
  })

  it("reads old sorts as view sorts, the default as none", () => {
    expect(purchaseOrderSortFromSearch("updated_desc")).toBeNull()
    expect(purchaseOrderSortFromSearch("supplier_desc")).toEqual({
      column: "supplier",
      dir: "desc",
    })
    expect(purchaseOrderSortFromSearch("total_asc")).toEqual({
      column: "total",
      dir: "asc",
    })
  })
})

describe("purchase order columns", () => {
  it("keeps every old column, in order", () => {
    expect(
      purchaseOrderColumns().map((column) => [column.id, column.label])
    ).toEqual([
      ["order", "Order"],
      ["supplier", "Supplier"],
      ["status", "Status"],
      ["receiving", "Receiving"],
      ["lines", "Lines"],
      ["reference", "Supplier reference"],
      ["updated", "Last changed"],
      ["total", "Total"],
    ])
  })

  it("downloads the words the old table showed", () => {
    const exported = databaseExportColumns(purchaseOrderColumns())
    const values = (row: PurchaseOrderSummary) =>
      exported.map((column) => column.value(row))
    expect(values(order())).toEqual([
      "PO-000012",
      "Gulf Phones",
      "Confirmed",
      "Partially received",
      4,
      "GP-77",
      "3 November 2026",
      1250.5,
    ])
  })

  it("types every column and lets the server filter Status", () => {
    const columns = purchaseOrderColumns()
    expect(columns.map((column) => column.type)).toEqual([
      "identifier",
      "relation",
      "status",
      "status",
      "number",
      "text",
      "date",
      "money",
    ])
    expect(
      columns.filter((column) => column.serverFilter).map((column) => column.id)
    ).toEqual(["status"])
  })

  it("shows no receiving on a draft with nothing received", () => {
    const [receiving] = purchaseOrderColumns().filter(
      (column) => column.id === "receiving"
    )
    expect(
      receiving.value(
        order({ status: "draft", receipt_status: "not_received" })
      )
    ).toBeNull()
    expect(receiving.value(order({ receipt_status: "not_received" }))).toBe(
      "Not received"
    )
  })
})

describe("purchase order face and words", () => {
  it("titles a card by number with the supplier beneath", () => {
    const face = purchaseOrderFace(order())
    expect(face.title).toBe("PO-000012")
    expect(face.subtitle).toBe("Gulf Phones")
    expect(face.muted).toBe(false)
    expect(purchaseOrderFace(order({ status: "cancelled" })).muted).toBe(true)
    expect(purchaseOrderRowLabel(order())).toBe("PO-000012, Gulf Phones")
  })

  it("keeps each status's own empty words and a search miss", () => {
    expect(
      purchaseOrderEmptyWords({ status: "draft", sort: "updated_desc" })
    ).toEqual({
      title: "No drafts",
      description: "Orders still being prepared appear here.",
      filtered: false,
    })
    expect(purchaseOrderEmptyWords({ sort: "updated_desc" }).title).toBe(
      "No purchase orders yet"
    )
    expect(
      purchaseOrderEmptyWords({
        status: "draft",
        supplier_id: "sup-1",
        sort: "updated_desc",
      })
    ).toEqual({
      title: "No matching orders",
      description: "Try another search or supplier.",
      filtered: true,
    })
  })
})
