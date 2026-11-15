import { describe, expect, it } from "vite-plus/test"

import { newInvoiceForItemLink } from "./invoice-links"
import { validateNewInvoiceSearch } from "./invoice-search"

describe("new invoice from a catalog item", () => {
  it("links to the new invoice with the item's code", () => {
    expect(newInvoiceForItemLink("IP15-128-BLK")).toMatchObject({
      to: "/invoices/new",
      search: { item: "IP15-128-BLK" },
    })
  })

  it("keeps an item code in the address and none when it is absent", () => {
    expect(validateNewInvoiceSearch({ item: "IP15-128-BLK" }).item).toBe(
      "IP15-128-BLK"
    )
    expect(validateNewInvoiceSearch({}).item).toBeUndefined()
  })
})
