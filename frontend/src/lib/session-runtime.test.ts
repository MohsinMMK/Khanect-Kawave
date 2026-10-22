import { describe, expect, it } from "vite-plus/test"
import { SessionRuntime, isBusinessRequest } from "./session-runtime"
import { BusinessScopeChangedError } from "./business-scope"
import type { AuthUser } from "./types"
import { DEFAULT_SHOP_LOCATION, shopLocation } from "./shop-location"

const user: AuthUser = {
  id: "staff-a",
  username: "staff",
  role: "owner",
  current_business: { business_id: "business-a", display_name: "A" },
  capabilities: ["business.manage", "sales.write"],
}
describe("observed server session", () => {
  it("sets the shop location before subscribers re-render and resets it on sign-out", () => {
    const runtime = new SessionRuntime()
    const kuwait = {
      country_code: "KW",
      time_zone: "Asia/Kuwait",
      base_currency: "KWD",
      money_scale: 3,
    }
    let seen: unknown = null
    runtime.subscribe(() => {
      seen = shopLocation()
    })
    runtime.adopt({
      ...user,
      current_business: { ...user.current_business!, location: kuwait },
    })
    expect(seen).toEqual(kuwait)
    runtime.beginCheck()
    expect(shopLocation()).toEqual(kuwait)
    runtime.adopt(null)
    expect(shopLocation()).toEqual(DEFAULT_SHOP_LOCATION)
  })
  it("keeps harmless profile refreshes stable but invalidates changed permissions", () => {
    const runtime = new SessionRuntime()
    runtime.adopt(user)
    const first = runtime.capture()
    runtime.adopt({
      ...user,
      current_business: { ...user.current_business!, display_name: "Renamed" },
      capabilities: [...user.capabilities!].reverse(),
    })
    expect(first.assertCurrent).not.toThrow()
    runtime.adopt({ ...user, capabilities: ["sales.write"] })
    expect(first.assertCurrent).toThrow(BusinessScopeChangedError)
  })
  it("wakes subscribers only when the observed session changes", () => {
    const runtime = new SessionRuntime()
    let wakes = 0
    runtime.subscribe(() => {
      wakes += 1
    })
    runtime.adopt(user)
    const snapshot = runtime.getSnapshot()
    runtime.adopt({ ...user, capabilities: [...user.capabilities!] })
    expect(wakes).toBe(1)
    expect(runtime.getSnapshot()).toBe(snapshot)
    runtime.adopt({
      ...user,
      current_business: { ...user.current_business!, display_name: "Renamed" },
    })
    expect(wakes).toBe(2)
    expect(runtime.getSnapshot().epoch).toBe(snapshot.epoch)
    runtime.adopt({ ...user, capabilities: ["sales.write"] })
    expect(wakes).toBe(3)
    expect(runtime.getSnapshot().epoch).toBe(snapshot.epoch + 1)
    runtime.adopt({ ...user, capabilities: ["sales.write"] }, true)
    expect(wakes).toBe(4)
  })
  it("closes business access before checking another tab's session and rejects old responses even for the same business", () => {
    const runtime = new SessionRuntime()
    runtime.adopt(user)
    const old = runtime.capture()
    runtime.beginCheck()
    expect(runtime.getSnapshot().user).toBeNull()
    expect(old.assertCurrent).toThrow(BusinessScopeChangedError)
    expect(runtime.capture().assertCurrent).toThrow(BusinessScopeChangedError)
    runtime.adopt(user)
    expect(old.assertCurrent).toThrow(BusinessScopeChangedError)
    expect(runtime.capture().assertCurrent).not.toThrow()
  })
  it("rejects old work after logout, business changes and forced same-business reauthentication", () => {
    const runtime = new SessionRuntime()
    for (const next of [
      null,
      { ...user, current_business: { business_id: "b", display_name: null } },
      user,
    ]) {
      runtime.adopt(user)
      const old = runtime.capture()
      runtime.adopt(next, true)
      expect(old.assertCurrent).toThrow(BusinessScopeChangedError)
    }
  })
  it("leaves public token and auth requests outside the business request gate", () => {
    expect(isBusinessRequest("/api/documents/1")).toBe(true)
    for (const path of [
      "/api/auth/me",
      "/api/public/businesses/a/quotes/b",
      "/api/health",
      "/api/ready",
    ])
      expect(isBusinessRequest(path)).toBe(false)
  })
})
