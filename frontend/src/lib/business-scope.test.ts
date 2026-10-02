import { describe, expect, it } from "vite-plus/test"
import {
  BusinessScopeController,
  BusinessScopeChangedError,
} from "./business-scope"

const a = { businessId: "business-a", membershipId: "membership-a" }
const b = { businessId: "business-b", membershipId: "membership-b" }

describe("business request scope", () => {
  it("separates identical record IDs and memberships in query cache keys", () => {
    const controller = new BusinessScopeController()
    controller.activate(a)
    const first = controller.capture()
    controller.activate(b)
    expect(first.queryKey(["documents", "same-id"])).not.toEqual(
      controller.capture().queryKey(["documents", "same-id"])
    )
    controller.activate({ ...a, membershipId: "renewed-membership" })
    expect(controller.capture().queryKey(["documents", "same-id"])).not.toEqual(
      first.queryKey(["documents", "same-id"])
    )
  })
  it("invalidates requests after logout or reauthentication to the same business", () => {
    const controller = new BusinessScopeController()
    controller.activate(a)
    const old = controller.capture()
    controller.activate(a)
    expect(old.assertCurrent).toThrow(BusinessScopeChangedError)
    const current = controller.capture()
    controller.activate(null)
    expect(current.assertCurrent).toThrow(BusinessScopeChangedError)
  })
  it("rejects late responses from a closed workspace and supports Strict Mode resumption", () => {
    const controller = new BusinessScopeController()
    controller.activate(a)
    const capture = controller.capture()
    controller.setAvailable(false)
    expect(capture.assertCurrent).toThrow(BusinessScopeChangedError)
    controller.setAvailable(true)
    expect(capture.assertCurrent).not.toThrow()
    controller.activate(b)
    expect(capture.assertCurrent).toThrow(BusinessScopeChangedError)
  })
  it("captures dispatch identity rather than a mutable profile reference", () => {
    const controller = new BusinessScopeController()
    const scope = { ...a }
    controller.activate(scope)
    scope.businessId = "other"
    expect(controller.capture().scope?.businessId).toBe(a.businessId)
  })
})
