import { describe, expect, it } from "vite-plus/test"

import { validateQuotesSearch } from "./quote-search"

describe("Quotes register search", () => {
  it("accepts only an exact server sort and keeps the default out", () => {
    expect(validateQuotesSearch({ sort: "total_asc" }).sort).toBe("total_asc")
    expect(validateQuotesSearch({ sort: "date_desc" }).sort).toBeUndefined()
    for (const sort of [
      "total_asc_extra",
      "total_asc_",
      "total__asc",
      "total_up",
      "total",
      "TOTAL_ASC",
    ])
      expect(validateQuotesSearch({ sort }).sort).toBeUndefined()
  })

  it("drops a stage on Overview, which shows every stage", () => {
    expect(
      validateQuotesSearch({ view: "overview", stage: "draft" }).stage
    ).toBeUndefined()
    expect(validateQuotesSearch({ view: "board", stage: "draft" }).stage).toBe(
      "draft"
    )
  })
})
