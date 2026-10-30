import { describe, expect, it } from "vite-plus/test"

import { readableCode, staffLabel } from "./staff-labels"

describe("readableCode", () => {
  it("turns a stored code without wording into words, after the catalog has none", () => {
    expect(staffLabel("sale_return")).toBe("Sale return")
    expect(readableCode("ready_for_pickup")).toBe("Ready For Pickup")
    expect(readableCode("_in__repair_")).toBe("In Repair")
    expect(readableCode("")).toBe("")
  })
})
