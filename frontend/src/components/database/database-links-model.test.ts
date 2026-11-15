import { describe, expect, it } from "vite-plus/test"

import { recordLink, recordLinkHref } from "./database-links-model"

describe("record link addresses", () => {
  it("opens each record on its own register", () => {
    expect(recordLinkHref("customer", "p 1")).toBe("/customers?customer=p%201")
    expect(recordLinkHref("catalog_brand", "b-1")).toBe("/catalog?brand=b-1")
  })

  it("opens a category as the catalog's Products filtered to it", () => {
    expect(recordLinkHref("catalog_category", "c-1")).toBe(
      "/catalog?view=products&category=c-1"
    )
  })

  it("keeps plain words when the row names no record", () => {
    expect(recordLink("customer", null, "Walk-in")).toEqual({
      id: "",
      label: "Walk-in",
    })
    expect(recordLink("customer", "p-1", null)).toBeNull()
  })
})
