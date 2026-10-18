import { describe, expect, it } from "vite-plus/test"

import {
  balanceSearchValue,
  customerBalanceFilters,
  customerTableSort,
  nextCustomerSort,
  validateCustomersSearch,
} from "./customer-register-search"
import { customerInitials } from "./customer-register-views"

describe("Customers register search", () => {
  it("keeps defaults and unknown values out of the URL", () => {
    expect(
      validateCustomersSearch({
        view: "list",
        q: "  ",
        balance: "nope",
        type: "robot",
        sort: "name_asc",
        customer: "",
      })
    ).toEqual({
      view: undefined,
      q: undefined,
      balance: undefined,
      type: undefined,
      group: undefined,
      sort: undefined,
      customer: undefined,
    })
  })

  it("orders balances canonically and drops unknown ones", () => {
    const search = validateCustomersSearch({ balance: "settled,bogus,overdue" })
    expect(search.balance).toBe("overdue,settled")
    expect(customerBalanceFilters(search)).toEqual(["overdue", "settled"])
    expect(balanceSearchValue([])).toBeUndefined()
  })

  it("accepts only server sort keys and flips the sorted column", () => {
    expect(validateCustomersSearch({ sort: "owed_desc" }).sort).toBe(
      "owed_desc"
    )
    expect(validateCustomersSearch({ sort: "phone_asc" }).sort).toBeUndefined()
    // Only an exact `<key>_<asc|desc>`; extra segments are dropped.
    for (const sort of [
      "owed_desc_extra",
      "name_asc_",
      "owed__desc",
      "owed_up",
      "owed",
      "OWED_DESC",
    ])
      expect(validateCustomersSearch({ sort }).sort).toBeUndefined()
    expect(nextCustomerSort("name_asc", "name")).toBe("name_desc")
    expect(nextCustomerSort("name_asc", "owed")).toBe("owed_desc")
    expect(nextCustomerSort("owed_desc", "name")).toBe("name_asc")
    expect(customerTableSort("activity_desc")).toEqual({
      key: "activity",
      direction: "desc",
    })
  })

  it("makes up to two initials for the side sheet", () => {
    expect(customerInitials("gulf devices w.l.l.")).toBe("GD")
    expect(customerInitials("  Fatima  ")).toBe("F")
    expect(customerInitials("محمد علي")).toBe("مع")
  })
})
