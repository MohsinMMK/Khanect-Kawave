import { describe, expect, it } from "vite-plus/test"

import { makeView } from "@/components/database/database-model"
import { legacySortParam } from "@/lib/route-search"

import {
  CUSTOMER_LEGACY_LINKS,
  customerLegacyFilters,
  validateCustomersSearch,
} from "./customer-register-search"
import { customerInitials } from "./customer-register-views"

describe("Customers register search", () => {
  it("keeps the search, the open customer, one-shot requests and older filter keys", () => {
    expect(
      validateCustomersSearch({
        view: "table",
        q: "  ",
        balance: "settled,overdue,nope",
        type: "company",
        group: "g1",
        sort: "owed_desc",
        page: "3",
        customer: "",
      })
    ).toEqual({
      view: undefined,
      q: undefined,
      customer: undefined,
      create: undefined,
      balance: "overdue,settled",
      type: "company",
      group: "g1",
      sort: "owed_desc",
      page: 3,
    })
    expect(
      validateCustomersSearch({
        view: "archived",
        customer: "c1",
        create: "true",
        type: "robot",
        sort: "owed_sideways",
        page: "1",
      })
    ).toEqual({
      view: "archived",
      q: undefined,
      customer: "c1",
      create: true,
      balance: undefined,
      type: undefined,
      group: undefined,
      sort: undefined,
      page: undefined,
    })
  })

  it("turns an older link into the view's filters and sort, then drops it", () => {
    const search = validateCustomersSearch({
      view: "board",
      balance: "overdue,owing",
      type: "person",
      group: "g1",
      sort: "activity_asc",
      page: "2",
    })
    const [link] = CUSTOMER_LEGACY_LINKS
    expect(link.when(search)).toBe(true)
    expect(link.when(validateCustomersSearch({ q: "ali" }))).toBe(false)
    expect(customerLegacyFilters(search)).toEqual({
      balance: ["overdue", "owing"],
      type: ["person"],
      group: ["g1"],
    })
    expect(link.sort?.(search)).toEqual({ column: "activity", dir: "asc" })
    const board = makeView({ id: "board", name: "Board", layout: "board" })
    const all = makeView({ id: "all", name: "All", layout: "table" })
    const archived = makeView({
      id: "mine",
      name: "Gone",
      layout: "table",
      filters: { status: ["archived"] },
    })
    expect(link.view?.(board, search)).toBe(true)
    expect(link.view?.(all, search)).toBe(false)
    expect(link.view?.(archived, { view: "archived" })).toBe(true)
    expect(link.drop).toEqual({
      view: undefined,
      balance: undefined,
      type: undefined,
      group: undefined,
      sort: undefined,
      page: undefined,
    })
  })

  it("reads an older sort as a column and direction", () => {
    expect(legacySortParam("owed_desc")).toEqual({
      column: "owed",
      dir: "desc",
    })
    expect(legacySortParam("name_up")).toBeUndefined()
    expect(legacySortParam(undefined)).toBeUndefined()
  })

  it("makes up to two initials", () => {
    expect(customerInitials("gulf devices w.l.l.")).toBe("GD")
    expect(customerInitials("  Fatima  ")).toBe("F")
    expect(customerInitials("محمد علي")).toBe("مع")
  })
})
