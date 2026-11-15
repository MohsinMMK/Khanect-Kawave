import { describe, expect, it } from "vite-plus/test"

import {
  makeView,
  type DatabaseRule,
} from "@/components/database/database-model"
import { buildCsv } from "@/lib/export-table"
import type { DocumentListRow } from "@/lib/types"

import {
  DEFAULT_PURCHASE_BILL_VIEWS,
  PURCHASE_BILL_VIEWS_STORAGE_KEY,
  purchaseBillColumns,
  purchaseBillDownloadName,
  purchaseBillExportColumns,
  purchaseBillFace,
  purchaseBillFilters,
  purchaseBillGroups,
  purchaseBillQueryOf,
  purchaseBillRowMatches,
  requestedPurchaseBillView,
} from "./purchase-bill-database"

const TODAY = "2026-11-13"

function view(
  filters: Record<string, string[]> = {},
  sort: { column: string; dir: "asc" | "desc" } | null = null
) {
  return makeView({ id: "v", name: "View", layout: "table", filters, sort })
}

function viewById(id: string) {
  const found = DEFAULT_PURCHASE_BILL_VIEWS.find((item) => item.id === id)
  if (!found) throw new Error(`No default view ${id}`)
  return found
}

function bill(overrides: Partial<DocumentListRow> = {}): DocumentListRow {
  return {
    id: "pur-1",
    doc_type: "supplier_purchase",
    status: "posted",
    doc_number: "PU-000001",
    party_id: "party-1",
    party_name: "Gulf Phones",
    originating_document_id: null,
    posted_at: "2026-11-03T06:00:00Z",
    transaction_date: "2026-10-28",
    total: "500.00",
    item_count: 2,
    ...overrides,
  }
}

describe("default purchase views", () => {
  it("keeps views under a versioned key of their own", () => {
    expect(PURCHASE_BILL_VIEWS_STORAGE_KEY).toBe("kawave.purchases.views.v1")
  })

  it("starts with Purchases, List, a Status board and Returns", () => {
    expect(
      DEFAULT_PURCHASE_BILL_VIEWS.map((item) => [item.id, item.layout])
    ).toEqual([
      ["purchases", "table"],
      ["list", "list"],
      ["board", "board"],
      ["returns", "table"],
    ])
    expect(viewById("board").group).toBe("status")
  })

  it("lists both kinds of purchase by default and returns in Returns", () => {
    expect(purchaseBillQueryOf(viewById("purchases"), "", TODAY).scope).toBe(
      "purchases"
    )
    expect(purchaseBillQueryOf(viewById("returns"), "", TODAY).scope).toBe(
      "purchase_return"
    )
    expect(purchaseBillDownloadName(viewById("purchases"))).toBe("Purchases")
    expect(purchaseBillDownloadName(viewById("returns"))).toBe(
      "Returns to supplier"
    )
  })

  it("opens the Returns view for an old view=returns link", () => {
    expect(
      requestedPurchaseBillView(
        { view: "returns" },
        DEFAULT_PURCHASE_BILL_VIEWS
      )
    ).toBe("returns")
    expect(
      requestedPurchaseBillView({}, DEFAULT_PURCHASE_BILL_VIEWS)
    ).toBeUndefined()
  })
})

describe("purchaseBillQueryOf", () => {
  it("asks for every purchase, newest first, with no dates by default", () => {
    expect(purchaseBillQueryOf(view(), "", TODAY)).toEqual({
      scope: "purchases",
      search: "",
      date_from: undefined,
      date_to: undefined,
      oldest_first: false,
    })
  })

  it("sends the type as the scope, as the old type filter did", () => {
    expect(
      purchaseBillQueryOf(view({ type: ["supplier_purchase"] }), "", TODAY)
        .scope
    ).toBe("supplier_purchase")
    expect(
      purchaseBillQueryOf(view({ type: ["customer_purchase"] }), "", TODAY)
        .scope
    ).toBe("customer_purchase")
    expect(
      purchaseBillQueryOf(view({ type: ["something-else"] }), "", TODAY).scope
    ).toBe("purchases")
  })

  it("trims the search", () => {
    expect(purchaseBillQueryOf(view(), "  3567 ", TODAY).search).toBe("3567")
  })

  it("ends each date range on the shop's today", () => {
    const range = (date: string, today = TODAY) => {
      const query = purchaseBillQueryOf(view({ date: [date] }), "", today)
      return [query.date_from, query.date_to]
    }
    expect(range("today")).toEqual([TODAY, TODAY])
    expect(range("last-7")).toEqual(["2026-11-07", TODAY])
    expect(range("last-30")).toEqual(["2026-10-15", TODAY])
    expect(range("last-7", "2026-03-01")).toEqual(["2026-02-23", "2026-03-01"])
    expect(range("unknown")).toEqual([undefined, undefined])
  })

  it("narrows the scope and dates by the Type and Date rules", () => {
    const ruled = (rules: DatabaseRule[]) =>
      purchaseBillQueryOf(
        makeView({ id: "v", name: "View", layout: "table", rules }),
        "",
        TODAY
      )
    const returnsOnly = ruled([
      { id: "r1", column: "type", op: "any_of", value: ["purchase_return"] },
    ])
    expect(returnsOnly.scope).toBe("purchase_return")
    // Purchases and returns together are more than one scope says.
    expect(
      ruled([
        {
          id: "r1",
          column: "type",
          op: "any_of",
          value: ["supplier_purchase", "purchase_return"],
        },
      ]).scope
    ).toBe("purchases")
    const dated = ruled([
      { id: "r1", column: "date", op: "on_or_after", value: "2026-11-01" },
    ])
    expect([dated.date_from, dated.date_to]).toEqual(["2026-11-01", undefined])
  })

  it("asks for oldest first only when Date sorts ascending", () => {
    const oldest = (sort: { column: string; dir: "asc" | "desc" } | null) =>
      purchaseBillQueryOf(view({}, sort), "", TODAY).oldest_first
    expect(oldest({ column: "date", dir: "asc" })).toBe(true)
    expect(oldest({ column: "date", dir: "desc" })).toBe(false)
    expect(oldest({ column: "total", dir: "asc" })).toBe(false)
    expect(oldest(null)).toBe(false)
  })
})

describe("purchaseBillRowMatches", () => {
  const supplier = bill()
  const customer = bill({ id: "pur-2", doc_type: "customer_purchase" })
  const giveBack = bill({ id: "ret-1", doc_type: "purchase_return" })
  const rows = [supplier, customer, giveBack]
  const shown = (filters: Record<string, string[]>) =>
    rows.filter(purchaseBillRowMatches(view(filters))).map((row) => row.id)

  it("keeps rows of another scope out while a page loads", () => {
    expect(shown({})).toEqual(["pur-1", "pur-2"])
    expect(shown({ type: ["customer_purchase"] })).toEqual(["pur-2"])
    expect(shown({ type: ["purchase_return"] })).toEqual(["ret-1"])
  })
})

describe("purchase columns, filters and boards", () => {
  it("has every column the old register showed, with the same data", () => {
    const columns = purchaseBillColumns()
    expect(columns.map((column) => column.id)).toEqual([
      "number",
      "party",
      "type",
      "items",
      "date",
      "status",
      "total",
    ])
    const byId = Object.fromEntries(
      columns.map((column) => [column.id, column])
    )
    const row = bill({ reversed: true })
    expect(byId.number.value(row)).toBe("PU-000001")
    expect(byId.party.value(row)).toBe("Gulf Phones")
    expect(byId.type.value(row)).toBe("supplier_purchase")
    expect(byId.items.value(row)).toBe(2)
    expect(byId.date.value(row)).toBe("2026-10-28")
    expect(byId.status.value(row)).toBe("reversed")
    expect(byId.total.value(row)).toBe(500)
    expect(columns.find((column) => column.title)?.id).toBe("number")
    expect(columns.map((column) => column.type)).toEqual([
      "identifier",
      "relation",
      "select",
      "number",
      "date",
      "status",
      "money",
    ])
    expect(
      columns.filter((column) => column.serverFilter).map((column) => column.id)
    ).toEqual(["type", "date"])
    // The server sorts by date only.
    expect(
      columns.filter((column) => column.sortable).map((column) => column.id)
    ).toEqual(["date"])
  })

  it("names the columns for returns", () => {
    const columns = purchaseBillColumns(true)
    expect(columns[0].label).toBe("Return")
    expect(columns[1].label).toBe("Supplier")
  })

  it("offers the Type and Date filters", () => {
    const filters = purchaseBillFilters()
    expect(filters.map((filter) => filter.id)).toEqual(["type", "date"])
    expect(filters[0].options.map((option) => option.value)).toEqual([
      "supplier_purchase",
      "customer_purchase",
      "purchase_return",
    ])
    expect(filters[1].options.map((option) => option.value)).toEqual([
      "today",
      "last-7",
      "last-30",
    ])
  })

  it("locks the Status and Type boards", () => {
    for (const group of purchaseBillGroups()) {
      expect(group.move).toBeUndefined()
      expect(group.locked).toBeTruthy()
    }
    const status = purchaseBillGroups()[0]
    expect(status.of(bill())).toBe("posted")
    expect(status.of(bill({ reversed: true }))).toBe("reversed")
  })

  it("reads a cancelled purchase quieter on a card", () => {
    expect(purchaseBillFace(bill()).subtitle).toBe("Gulf Phones")
    expect(purchaseBillFace(bill({ reversed: true })).muted).toBe(true)
    expect(purchaseBillFace(bill()).muted).toBe(false)
  })
})

describe("purchase download columns", () => {
  it("keeps Saved at and the IMEI or serial numbers recorded at posting", () => {
    const identity = {
      recorded_at_posting: true,
      product_name: "Phone",
      variant_name: "128GB",
      sku: "SKU-1",
      imeis: ["111111111111111", "222222222222222"],
      serial: "SN-1",
      serial_manufacturer_scope: null,
      service_name: null,
    }
    const line = {
      line_no: 1,
      line_kind: "device",
      variant_id: "variant-1",
      device_id: "device-1",
      service_id: null,
      quantity: "1.0000",
      unit_price: "900.00",
      unit_cost: "900.00",
      line_amount: "900.00",
      memo: "",
      identity,
    }
    const recorded = bill({
      lines: [line],
    } as unknown as Partial<DocumentListRow>)
    const unrecorded = bill({
      id: "pur-2",
      lines: [
        { ...line, identity: { ...identity, recorded_at_posting: false } },
      ],
    } as unknown as Partial<DocumentListRow>)

    const columns = purchaseBillExportColumns(() => "3 Nov 2026, 09:00")
    expect(columns.map((column) => column.header)).toEqual(
      expect.arrayContaining(["Saved at", "IMEI or serial numbers"])
    )

    const [header, posted, notPosted] = buildCsv(columns, [
      recorded,
      unrecorded,
    ])
      .trim()
      .split(/\r?\n/)
    expect(header).toContain("IMEI or serial numbers")
    expect(header).toContain("Saved at")
    expect(posted).toContain("3 Nov 2026, 09:00")
    expect(posted).toContain("111111111111111 | 222222222222222 | SN-1")
    expect(notPosted).not.toContain("111111111111111")
  })
})
