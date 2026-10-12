import { describe, expect, it } from "vite-plus/test"

import { roleCapabilities } from "@/test/permission-fixtures"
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

  it("follows per-person permissions for create shortcuts", () => {
    const accountant = shortcutDefs(
      "accountant",
      FULL_CAPABILITIES,
      roleCapabilities("accountant", {
        purchase_record: false,
        catalog_write: false,
        stock_manage: false,
        supplier_payment_record: false,
      })
    ).map((item) => item.id)
    for (const hidden of [
      "receive-stock",
      "new-purchase-order",
      "start-trade-in",
      "add-catalog-item",
      "start-stocktake",
      "money-supplier-payment",
      "money-expense",
    ]) {
      expect(accountant).not.toContain(hidden)
    }
    // Reading destinations and role-only tasks stay.
    expect(accountant).toContain("transfers")
    const cashier = shortcutDefs(
      "cashier",
      FULL_CAPABILITIES,
      roleCapabilities("cashier", { customer_payment_record: false })
    ).map((item) => item.id)
    expect(cashier).not.toContain("money-customer-payment")
    expect(cashier).not.toContain("money-customer-deposit")
    expect(cashier).toContain("money-cash-shift")
  })

  it("hints New sale with the Alt+N chord", () => {
    const sale = shortcutDefs("cashier", FULL_CAPABILITIES).find(
      (item) => item.id === "new-sale"
    )
    expect(sale?.hint).toBe("Alt N")
  })
})

describe("settingDefs", () => {
  it("shows every section to owners even without a capability list", () => {
    const ids = settingDefs("owner", FULL_CAPABILITIES).map((item) => item.id)
    expect(ids).toEqual([
      "settings-profile",
      "settings-appearance",
      "settings-devices",
      "settings-shop",
      "settings-locations",
      "settings-documents",
      "settings-warranty",
      "settings-team",
      "settings-capabilities",
      "settings-readiness",
      "settings-system",
    ])
    expect(settingDefs("owner").map((item) => item.id)).toEqual(ids)
  })

  it("hides view-only shop policy from staff and keeps books sections for accountants", () => {
    expect(
      settingDefs("cashier", FULL_CAPABILITIES, []).map((item) => item.id)
    ).toEqual([
      "settings-profile",
      "settings-appearance",
      "settings-devices",
      "settings-system",
    ])
    expect(
      settingDefs("accountant", FULL_CAPABILITIES, []).map((item) => item.id)
    ).toEqual([
      "settings-profile",
      "settings-appearance",
      "settings-devices",
      "settings-locations",
      "settings-documents",
      "settings-warranty",
      "settings-system",
    ])
    expect(
      settingDefs(
        "accountant",
        { ...FULL_CAPABILITIES, warranties: false },
        []
      ).map((item) => item.id)
    ).not.toContain("settings-warranty")
  })

  it("shows team and shop policy when those capabilities are granted", () => {
    const ids = settingDefs("cashier", FULL_CAPABILITIES, [
      "member_manage",
      "business_configure",
    ]).map((item) => item.id)
    expect(ids).toContain("settings-team")
    expect(ids).toContain("settings-shop")
    expect(ids).not.toContain("settings-warranty")
    expect(ids).toContain("settings-capabilities")
    expect(ids).not.toContain("settings-readiness")
    expect(ids).not.toContain("settings-locations")
    expect(ids).not.toContain("settings-documents")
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
