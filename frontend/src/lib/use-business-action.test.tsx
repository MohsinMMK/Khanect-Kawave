import { act, renderHook } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vite-plus/test"
import { BusinessScopeChangedError } from "./business-scope"
import { sessionRuntime } from "./session-runtime"
import { useBusinessAction } from "./use-business-action"
const user = {
  id: "staff",
  username: "staff",
  role: "owner" as const,
  current_business: { business_id: "a", display_name: "A" },
}
afterEach(() => sessionRuntime.adopt(null, true))
describe("manual editor dispatch fences", () => {
  it("rejects an old callback after unmount instead of posting into the newly selected business", () => {
    sessionRuntime.adopt(user, true)
    const hook = renderHook(useBusinessAction)
    const savedAction = hook.result.current
    hook.unmount()
    sessionRuntime.adopt(
      { ...user, current_business: { business_id: "b", display_name: "B" } },
      true
    )
    const request = vi.fn()
    expect(() => savedAction(request)).toThrow(BusinessScopeChangedError)
    expect(request).not.toHaveBeenCalled()
  })
  it("rejects delayed file preparation completed after a business switch", async () => {
    sessionRuntime.adopt(user, true)
    const hook = renderHook(useBusinessAction)
    const action = hook.result.current
    let finish!: () => void
    const preparation = new Promise<void>((resolve) => {
      finish = resolve
    })
    const request = vi.fn(async () => "uploaded")
    const upload = (async () => {
      await preparation
      return action(request)
    })()
    const outcome = expect(upload).rejects.toBeInstanceOf(
      BusinessScopeChangedError
    )
    act(() =>
      sessionRuntime.adopt(
        { ...user, current_business: { business_id: "b", display_name: "B" } },
        true
      )
    )
    finish()
    await outcome
    expect(request).not.toHaveBeenCalled()
  })

  it("rechecks the captured editor after asynchronous file processing and between staged writes", async () => {
    sessionRuntime.adopt(user, true)
    const hook = renderHook(useBusinessAction)
    const action = hook.result.current
    const first = vi.fn(async () => "first saved")
    const second = vi.fn(async () => "second saved")
    expect(await action(first)).toBe("first saved")
    act(() => sessionRuntime.beginCheck())
    expect(() => action(second)).toThrow(BusinessScopeChangedError)
    expect(second).not.toHaveBeenCalled()
  })
})
