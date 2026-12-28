import { describe, expect, it } from "vite-plus/test"

import { shopFrom } from "@/lib/business-type"
import { roleCapabilities } from "@/test/permission-fixtures"
import { canGoTo, settingDefs, shortcutDefs } from "./shortcut-defs"

const FULL_CAPABILITIES = {
  device_identity: true,
  trade_ins: true,
  warranties: true,
  immediate_services: true,
  delivery: false,
  table_service: false,
  rooms: false,
}

describe("shortcutDefs", () => {
  it("gives cashiers only the all-roles tasks and accountants books rows but not owner rows", () => {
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

    const accountantIds = shortcutDefs("accountant", FULL_CAPABILITIES).map(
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
      expect(accountantIds).toContain(visible)
    }
    expect(accountantIds).not.toContain("new-adjustment")
  })

  it("gives owners every row including adjustments and periods and hides trade-in while its capability is off", () => {
    const ids = shortcutDefs("owner", FULL_CAPABILITIES).map((item) => item.id)
    expect(ids).toContain("new-adjustment")
    expect(ids).toContain("new-accounting-period")
    expect(ids).toContain("start-trade-in")

    const tradeInIds = shortcutDefs("owner", {
      ...FULL_CAPABILITIES,
      trade_ins: false,
    }).map((item) => item.id)
    expect(tradeInIds).not.toContain("start-trade-in")
    expect(tradeInIds).toContain("receive-stock")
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
})

describe("settingDefs", () => {
  it("shows every section to owners without a capability list, hides view-only shop policy from staff and keeps books sections for accountants", () => {
    const ids = settingDefs("owner", FULL_CAPABILITIES).map((item) => item.id)
    expect(ids).toEqual([
      "settings-profile",
      "settings-appearance",
      "settings-devices",
      "settings-shop",
      "settings-locations",
      "settings-documents",
      "settings-warranty",
      "settings-quick-keys",
      "settings-team",
      "settings-capabilities",
      "settings-readiness",
      "settings-integrations",
      "settings-system",
    ])
    expect(
      settingDefs("owner", shopFrom(undefined).features).map((item) => item.id)
    ).toEqual(ids)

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

  it("lists Contact support for email sign-ins and Your data for their owners", () => {
    const owner = settingDefs("owner", FULL_CAPABILITIES, undefined, true).map(
      (item) => item.id
    )
    expect(owner).toContain("settings-support")
    expect(owner).toContain("settings-data")
    const cashier = settingDefs("cashier", FULL_CAPABILITIES, [], true).map(
      (item) => item.id
    )
    expect(cashier).toContain("settings-support")
    expect(cashier).not.toContain("settings-data")
  })
})

describe("canGoTo", () => {
  it("keeps cashiers off books destinations", () => {
    expect(canGoTo("/purchases", "cashier")).toBe(false)
    expect(canGoTo("/purchases", "owner")).toBe(true)
    expect(canGoTo("/invoices", "cashier")).toBe(true)
  })
})
