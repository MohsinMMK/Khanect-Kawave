import { describe, expect, it } from "vite-plus/test"
import { parsePartyImport } from "./party-import"

describe("party import", () => {
  it("preserves quoted names, multiline notes and both roles", () => {
    const rows = parsePartyImport(
      '\uFEFFdisplay_name,role,notes\r\n"Example, Trading",both,"Line one\nLine two"\r\nCustomer,customer,'
    )
    expect(rows[0]).toEqual({
      row_number: 2,
      display_name: "Example, Trading",
      is_customer: true,
      is_supplier: true,
      notes: "Line one\nLine two",
    })
    expect(rows[1].is_supplier).toBe(false)
  })
  it("rejects unknown roles and columns before sending anything", () => {
    expect(() =>
      parsePartyImport("display_name,role,notes\nExample,client,")
    ).toThrow("role must")
    expect(() =>
      parsePartyImport("name,role,notes\nExample,customer,")
    ).toThrow("template columns")
    expect(() =>
      parsePartyImport("display_name,role,notes\n,customer,")
    ).toThrow("name is required")
  })
  it("rejects batches beyond the server limit", () => {
    expect(() =>
      parsePartyImport(
        "display_name,role,notes\n" + "Name,customer,\n".repeat(501)
      )
    ).toThrow("1–500")
  })
})
