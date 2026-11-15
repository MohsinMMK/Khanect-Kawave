import { describe, expect, it } from "vite-plus/test"

import { validateCustomersSearch } from "./customer-register-search"
import { customerInitials } from "./customer-register-views"

describe("Customers register search", () => {
  it("keeps only the search, the open customer and one-shot requests", () => {
    expect(
      validateCustomersSearch({
        view: "table",
        q: "  ",
        balance: "overdue",
        type: "company",
        sort: "owed_desc",
        customer: "",
      })
    ).toEqual({
      view: undefined,
      q: undefined,
      customer: undefined,
      create: undefined,
    })
    expect(
      validateCustomersSearch({
        view: "archived",
        customer: "c1",
        create: "true",
      })
    ).toEqual({ view: "archived", q: undefined, customer: "c1", create: true })
  })

  it("makes up to two initials", () => {
    expect(customerInitials("gulf devices w.l.l.")).toBe("GD")
    expect(customerInitials("  Fatima  ")).toBe("F")
    expect(customerInitials("محمد علي")).toBe("مع")
  })
})
