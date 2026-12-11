import { describe, expect, it } from "vite-plus/test"

import { translate } from "@/lib/i18n/i18n"

import {
  PERMISSION_GROUP_LABELS,
  PERMISSION_KEYS,
  PERMISSIONS,
  can,
  isAdjustable,
  isPermissionKey,
  jobDefault,
  type PermissionKey,
} from "./permissions"

const CASHIER_DEFAULTS: PermissionKey[] = [
  "sales_document_issue",
  "kitchen_update",
  "rooms_update",
  "sale_return",
  "delivery_request",
  "customer_payment_record",
  "party_write",
]

describe("permissions", () => {
  it("lists the seventeen permissions once each", () => {
    expect(PERMISSION_KEYS).toHaveLength(17)
    expect(PERMISSIONS.map((definition) => definition.key).sort()).toEqual(
      [...PERMISSION_KEYS].sort()
    )
  })

  it("gives owners and accountants everything and cashiers the counter basics, and lets the owner adjust accountants, and cashiers only where listed", () => {
    for (const key of PERMISSION_KEYS) {
      expect(jobDefault("owner", key)).toBe(true)
      expect(jobDefault("accountant", key)).toBe(key !== "agents_manage")
      expect(jobDefault("cashier", key)).toBe(CASHIER_DEFAULTS.includes(key))
    }
    for (const key of PERMISSION_KEYS) {
      expect(isAdjustable("owner", key)).toBe(false)
      expect(isAdjustable("accountant", key)).toBe(true)
    }
    const cashierAdjustable = PERMISSION_KEYS.filter((key) =>
      isAdjustable("cashier", key)
    )
    expect(cashierAdjustable.sort()).toEqual(
      [...CASHIER_DEFAULTS, "price_override", "backdate"].sort()
    )
  })

  it("starts a manager as an accountant, a waiter without money and the kitchen with its tickets alone", () => {
    for (const key of PERMISSION_KEYS) {
      expect(jobDefault("manager", key)).toBe(jobDefault("accountant", key))
      expect(isAdjustable("manager", key)).toBe(true)
      // The owner may hand a waiter anything a cashier may have.
      expect(isAdjustable("waiter", key)).toBe(isAdjustable("cashier", key))
      expect(jobDefault("kitchen", key)).toBe(key === "kitchen_update")
      expect(isAdjustable("kitchen", key)).toBe(key === "kitchen_update")
      expect(jobDefault("housekeeping", key)).toBe(key === "rooms_update")
    }
    expect(
      PERMISSION_KEYS.filter((key) => jobDefault("waiter", key)).sort()
    ).toEqual(["kitchen_update", "party_write", "rooms_update"])
    expect(can({ role: "cashier", job: "waiter" }, "sale_return")).toBe(false)
  })

  it("reads the server's effective set when the session lists one, else falls back to the role default, always allows owners and never allows a signed-out visitor", () => {
    const cashier = {
      role: "cashier" as const,
      capabilities: ["price_override", "customer_payment_record"],
    }
    expect(can(cashier, "price_override")).toBe(true)
    expect(can(cashier, "customer_payment_record")).toBe(true)
    // Turned off for this person even though cashiers have it by default.
    expect(can(cashier, "sale_return")).toBe(false)

    expect(can({ role: "cashier" }, "sale_return")).toBe(true)
    expect(can({ role: "cashier" }, "price_override")).toBe(false)
    expect(can({ role: "accountant" }, "document_reverse")).toBe(true)

    expect(can({ role: "owner", capabilities: [] }, "stock_manage")).toBe(true)
    expect(can(null, "sale_return")).toBe(false)
    expect(can(undefined, "sale_return")).toBe(false)
  })

  it("recognises only listed keys and has English and Arabic words for every permission and group", () => {
    expect(isPermissionKey("backdate")).toBe(true)
    expect(isPermissionKey("member_manage")).toBe(false)
    expect(isPermissionKey(42)).toBe(false)

    for (const definition of PERMISSIONS) {
      for (const key of [definition.label, definition.description]) {
        expect(translate("en", key)).not.toBe(key)
        expect(translate("ar", key)).not.toBe(translate("en", key))
      }
    }
    for (const key of Object.values(PERMISSION_GROUP_LABELS)) {
      expect(translate("ar", key)).not.toBe(translate("en", key))
    }
  })
})
