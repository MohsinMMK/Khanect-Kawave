import { describe, expect, it } from "vite-plus/test"

import { uniquePageRows } from "./register-state"

describe("uniquePageRows", () => {
  it("lists a row that came back on a later page once, in first-seen order", () => {
    const pages = [
      { rows: [{ id: "a" }, { id: "b" }] },
      { rows: [{ id: "b" }, { id: "c" }] },
    ]
    expect(uniquePageRows(pages).map((row) => row.id)).toEqual(["a", "b", "c"])
  })

  it("reads no pages as no rows", () => {
    expect(uniquePageRows(undefined)).toEqual([])
  })
})
