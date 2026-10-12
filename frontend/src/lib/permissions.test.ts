import { describe, expect, it } from "vite-plus/test"

import { translate } from "@/lib/i18n/i18n"

import {
  PERMISSION_GROUP_LABELS,
  PERMISSION_KEYS,
  PERMISSIONS,
  can,
  effectivePermissions,
  isAdjustable,
  isPermissionKey,
  roleDefault,
  type PermissionKey,
} from "./permissions"

const CASHIER_DEFAULTS: PermissionKey[] = [
  "sale_return",
  "delivery_request",
  "customer_payment_record",
  "party_write",
]

describe("permissions", () => {
  it("lists the twelve permissions once each", () => {
    expect(PERMISSION_KEYS).toHaveLength(12)
    expect(PERMISSIONS.map((definition) => definition.key).sort()).toEqual(
      [...PERMISSION_KEYS].sort()
    )
  })

  it("gives owners and accountants everything and cashiers the counter basics", () => {
    for (const key of PERMISSION_KEYS) {
      expect(roleDefault("owner", key)).toBe(true)
      expect(roleDefault("accountant", key)).toBe(true)
      expect(roleDefault("cashier", key)).toBe(CASHIER_DEFAULTS.includes(key))
    }
  })

  it("lets the owner adjust accountants, and cashiers only where listed", () => {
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

  it("reads the server's effective set when the session lists one", () => {
    const cashier = {
      role: "cashier" as const,
      capabilities: ["price_override", "customer_payment_record"],
    }
    expect(can(cashier, "price_override")).toBe(true)
    expect(can(cashier, "customer_payment_record")).toBe(true)
    // Turned off for this person even though cashiers have it by default.
    expect(can(cashier, "sale_return")).toBe(false)
    expect(
      effectivePermissions(cashier).map((definition) => definition.key)
    ).toEqual(["price_override", "customer_payment_record"])
  })

  it("falls back to the role default without a capability list", () => {
    expect(can({ role: "cashier" }, "sale_return")).toBe(true)
    expect(can({ role: "cashier" }, "price_override")).toBe(false)
    expect(can({ role: "accountant" }, "document_reverse")).toBe(true)
  })

  it("always allows owners and never allows a signed-out visitor", () => {
    expect(can({ role: "owner", capabilities: [] }, "stock_manage")).toBe(true)
    expect(can(null, "sale_return")).toBe(false)
    expect(can(undefined, "sale_return")).toBe(false)
  })

  it("recognises only listed keys", () => {
    expect(isPermissionKey("backdate")).toBe(true)
    expect(isPermissionKey("member_manage")).toBe(false)
    expect(isPermissionKey(42)).toBe(false)
  })

  it("has English and Arabic words for every permission and group", () => {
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
