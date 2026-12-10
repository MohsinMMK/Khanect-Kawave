import { describe, expect, it } from "vite-plus/test"

import { capabilityLocked, shopTypeChoices, withCapability } from "./shop-types"
import { businessTypesFixture } from "@/test/shop-settings-fixtures"

const [electronics, generalRetail, restaurant] =
  shopTypeChoices(businessTypesFixture)

const NONE = {
  device_identity: false,
  trade_ins: false,
  warranties: false,
  immediate_services: false,
  delivery: false,
  table_service: false,
}

describe("shop types", () => {
  it("keeps trade-ins and warranties tied to IMEI tracking", () => {
    expect(withCapability(NONE, "trade_ins", true)).toMatchObject({
      device_identity: true,
      trade_ins: true,
    })
    const all = {
      ...NONE,
      device_identity: true,
      trade_ins: true,
      warranties: true,
    }
    expect(withCapability(all, "device_identity", false)).toEqual(NONE)
    expect(withCapability(NONE, "delivery", true)).toEqual({
      ...NONE,
      delivery: true,
      table_service: false,
    })
  })

  it("locks IMEI tracking only for electronics", () => {
    expect(capabilityLocked(electronics, "device_identity")).toBe(true)
    expect(capabilityLocked(electronics, "trade_ins")).toBe(false)
    expect(capabilityLocked(generalRetail, "device_identity")).toBe(false)
    expect(generalRetail.defaults.device_identity).toBe(false)
  })

  it("turns tables on and device features off for a restaurant", () => {
    expect(restaurant.defaults).toEqual({ ...NONE, table_service: true })
    for (const key of ["device_identity", "trade_ins", "warranties"] as const)
      expect(capabilityLocked(restaurant, key)).toBe(true)
    expect(capabilityLocked(restaurant, "table_service")).toBe(false)
    expect(restaurant.lockedReason).toBe(
      "settings.capabilities.restaurantNoDevices"
    )
  })

  it("leaves out a type it has no words for", () => {
    const unknown = { ...electronics, value: "pending" as "electronics" }
    expect(shopTypeChoices([unknown])).toEqual([])
    expect(shopTypeChoices(undefined)).toEqual([])
  })
})
