import { describe, expect, it } from "vite-plus/test"

import {
  capabilityLocked,
  lockedHint,
  shopTypeFor,
  withCapability,
} from "./shop-types"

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
    expect(capabilityLocked("electronics", "device_identity")).toBe(true)
    expect(capabilityLocked("electronics", "trade_ins")).toBe(false)
    expect(capabilityLocked("general_retail", "device_identity")).toBe(false)
    expect(shopTypeFor("general_retail")?.features.device_identity).toBe(false)
    expect(shopTypeFor("pending")).toBeUndefined()
  })

  it("turns tables on and device features off for a restaurant", () => {
    const restaurant = shopTypeFor("restaurant")
    expect(restaurant?.features).toEqual({ ...NONE, table_service: true })
    for (const key of ["device_identity", "trade_ins", "warranties"] as const)
      expect(capabilityLocked("restaurant", key)).toBe(true)
    expect(capabilityLocked("restaurant", "table_service")).toBe(false)
    expect(lockedHint("restaurant")).toBe(
      "settings.capabilities.restaurantNoDevices"
    )
  })
})
