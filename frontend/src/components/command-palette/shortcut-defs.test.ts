import { describe, expect, it } from "vite-plus/test"

import { canGoTo, settingDefs, shortcutDefs } from "./shortcut-defs"

const FULL_CAPABILITIES = {
  device_identity: true,
  trade_ins: true,
  warranties: true,
  immediate_services: true,
  delivery: false,
}

describe("shortcutDefs", () => {
  it("gives cashiers only the all-roles tasks", () => {
    const ids = shortcutDefs("cashier", FULL_CAPABILITIES).map(
      (item) => item.id
    )
    expect(ids).toContain("new-sale")
    expect(ids).toContain("new-invoice")
    expect(ids).toContain("new-quote")
    expect(ids).toContain("money-customer-payment")
    expect(ids).toContain("money-customer-deposit")
    expect(ids).toContain("money-cash-shift")
    for (const hidden of [
      "receive-stock",
      "new-purchase-order",
      "start-trade-in",
      "add-catalog-item",
      "start-stocktake",
      "new-adjustment",
      "transfers",
      "money-supplier-payment",
      "money-expense",
      "new-accounting-period",
    ]) {
      expect(ids).not.toContain(hidden)
    }
  })

  it("gives accountants books rows but not owner rows", () => {
    const ids = shortcutDefs("accountant", FULL_CAPABILITIES).map(
      (item) => item.id
    )
    for (const visible of [
      "receive-stock",
      "new-purchase-order",
      "start-trade-in",
      "add-catalog-item",
      "start-stocktake",
      "transfers",
      "money-supplier-payment",
      "money-expense",
      "new-accounting-period",
    ]) {
      expect(ids).toContain(visible)
    }
    expect(ids).not.toContain("new-adjustment")
  })

  it("gives owners every row including adjustments and periods", () => {
    const ids = shortcutDefs("owner", FULL_CAPABILITIES).map((item) => item.id)
    expect(ids).toContain("new-adjustment")
    expect(ids).toContain("new-accounting-period")
    expect(ids).toContain("start-trade-in")
  })

  it("hides trade-in while its capability is off", () => {
    const ids = shortcutDefs("owner", {
      ...FULL_CAPABILITIES,
      trade_ins: false,
    }).map((item) => item.id)
    expect(ids).not.toContain("start-trade-in")
    expect(ids).toContain("receive-stock")
  })

  it("hints New sale with the Alt+N chord", () => {
    const sale = shortcutDefs("cashier", FULL_CAPABILITIES).find(
      (item) => item.id === "new-sale"
    )
    expect(sale?.hint).toBe("Alt N")
  })
})

describe("settingDefs", () => {
  it("shows every section to owners", () => {
    const ids = settingDefs("owner", FULL_CAPABILITIES).map((item) => item.id)
    expect(ids).toContain("settings-readiness")
    expect(ids).toContain("settings-warranty")
    expect(ids).toContain("settings-appearance")
  })

  it("hides readiness from non-owners", () => {
    for (const role of ["accountant", "cashier"] as const) {
      const ids = settingDefs(role, FULL_CAPABILITIES).map((item) => item.id)
      expect(ids).not.toContain("settings-readiness")
      expect(ids).toContain("settings-appearance")
    }
  })

  it("hides warranty while its capability is off", () => {
    const ids = settingDefs("owner", {
      ...FULL_CAPABILITIES,
      warranties: false,
    }).map((item) => item.id)
    expect(ids).not.toContain("settings-warranty")
    expect(ids).toContain("settings-readiness")
  })
})

describe("canGoTo", () => {
  it("keeps cashiers off books destinations", () => {
    expect(canGoTo("/purchases", "cashier")).toBe(false)
    expect(canGoTo("/purchases", "owner")).toBe(true)
    expect(canGoTo("/invoices", "cashier")).toBe(true)
  })
})
