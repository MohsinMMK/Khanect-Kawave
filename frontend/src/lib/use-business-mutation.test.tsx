import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { act, renderHook, waitFor } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vite-plus/test"
import type { ReactNode } from "react"
import { useBusinessMutation } from "./use-business-mutation"
import { businessQueryKey, sessionRuntime } from "./session-runtime"
import { BusinessScopeChangedError } from "./business-scope"
import type { AuthUser } from "./types"
const a: AuthUser = {
  id: "a",
  username: "staff",
  role: "owner",
  current_business: { business_id: "a", display_name: "A" },
}
const b: AuthUser = {
  ...a,
  current_business: { business_id: "b", display_name: "B" },
}
function wrapper({ children }: { children: ReactNode }) {
  const client = new QueryClient({
    defaultOptions: { mutations: { retry: false }, queries: { retry: false } },
  })
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>
}
afterEach(() => sessionRuntime.adopt(null, true))
describe("business mutation editor scope", () => {
  it("does not dispatch a saved callback from an unmounted old-business editor", async () => {
    sessionRuntime.adopt(a, true)
    const mutationFn = vi.fn(async () => "saved")
    const hook = renderHook(() => useBusinessMutation({ mutationFn }), {
      wrapper,
    })
    const oldMutate = hook.result.current.mutateAsync
    hook.unmount()
    sessionRuntime.adopt(b, true)
    await expect(oldMutate()).rejects.toBeInstanceOf(BusinessScopeChangedError)
    expect(mutationFn).not.toHaveBeenCalled()
  })
  it("blocks success callbacks for late old-business responses", async () => {
    sessionRuntime.adopt(a, true)
    let resolve!: (value: string) => void
    const pending = new Promise<string>((accept) => {
      resolve = accept
    })
    const onSuccess = vi.fn()
    const mutationFn = vi.fn(() => pending)
    const hook = renderHook(
      () => useBusinessMutation({ mutationFn, onSuccess }),
      { wrapper }
    )
    let operation!: Promise<string>
    act(() => {
      operation = hook.result.current.mutateAsync()
    })
    const outcome = expect(operation).rejects.toBeInstanceOf(
      BusinessScopeChangedError
    )
    await waitFor(() => expect(mutationFn).toHaveBeenCalledOnce())
    act(() => sessionRuntime.adopt(b, true))
    await act(async () => {
      resolve("old receipt")
      await outcome
    })
    expect(onSuccess).not.toHaveBeenCalled()
  })
  it("separates identical record IDs across businesses, users and reauthentication", () => {
    sessionRuntime.adopt(a, true)
    const first = businessQueryKey(["documents", "same"])
    sessionRuntime.adopt(b, true)
    expect(businessQueryKey(["documents", "same"])).not.toEqual(first)
    sessionRuntime.adopt(a, true)
    expect(businessQueryKey(["documents", "same"])).not.toEqual(first)
    sessionRuntime.adopt({ ...a, id: "other" }, true)
    expect(businessQueryKey(["documents", "same"])).not.toEqual(first)
  })
})
