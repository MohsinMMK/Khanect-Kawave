import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { act, renderHook } from "@testing-library/react"
import { describe, expect, it, vi } from "vite-plus/test"
import type { ReactNode } from "react"
import { createPosHeldCart, updatePosHeldCart } from "@/lib/api"
import { ApiRequestError } from "@/lib/http"
import type { PosHeldCartContent, PosHeldCartView } from "@/lib/types"
import { useHeldCart } from "./use-held-cart"
vi.mock("@/lib/api", () => ({
  createPosHeldCart: vi.fn(),
  updatePosHeldCart: vi.fn(),
}))
const content: PosHeldCartContent = {
  schema_version: 1,
  party_id: null,
  memo: null,
  discount_amount: "0.00",
  manual_discount_reason: null,
  warranty_policy_id: null,
  lines: [
    {
      client_line_id: "1",
      kind: "service",
      service_id: "setup",
      unit_price: "50.00",
    },
  ],
  tender_intent: [],
}
const view = {
  id: "held",
  version: 1,
  status: "open",
  content,
} as PosHeldCartView
function setup() {
  vi.mocked(createPosHeldCart).mockReset()
  vi.mocked(updatePosHeldCart).mockReset()
  const guard = vi.fn()
  const queryClient = new QueryClient()
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  )
  return { ...renderHook(() => useHeldCart(guard), { wrapper }), guard }
}
describe("held save recovery", () => {
  it("retains an uncertain creation and retries the identical request despite edited inputs", async () => {
    const { result, guard } = setup()
    vi.mocked(createPosHeldCart)
      .mockRejectedValueOnce(new TypeError("Lost response"))
      .mockResolvedValueOnce(view)
    await act(async () => {
      await result.current.save(content)
    })
    expect(result.current.uncertain).toBe(true)
    expect(result.current.isRetained()).toBe(true)
    await act(async () => {
      await result.current.save({ ...content, memo: "changed" })
    })
    expect(createPosHeldCart).toHaveBeenCalledTimes(2)
    expect(vi.mocked(createPosHeldCart).mock.calls[1]).toEqual(
      vi.mocked(createPosHeldCart).mock.calls[0]
    )
    expect(result.current.active?.id).toBe("held")
    expect(result.current.isRetained()).toBe(false)
    expect(guard).toHaveBeenLastCalledWith(false)
  })
  it("releases definite rejection for local correction and a new attempt", async () => {
    const { result } = setup()
    vi.mocked(createPosHeldCart)
      .mockRejectedValueOnce(
        new ApiRequestError("Rejected", 400, "validation_failed")
      )
      .mockResolvedValueOnce(view)
    await act(async () => {
      await result.current.save(content)
    })
    expect(result.current.uncertain).toBe(false)
    expect(result.current.isRetained()).toBe(false)
    await act(async () => {
      await result.current.save({ ...content, memo: "corrected" })
    })
    expect(
      vi.mocked(createPosHeldCart).mock.calls[1]?.[0].idempotency_key
    ).not.toEqual(
      vi.mocked(createPosHeldCart).mock.calls[0]?.[0].idempotency_key
    )
  })
  it("requires reload after unknown CAS and never blindly reissues the PUT", async () => {
    const { result } = setup()
    act(() => result.current.adopt(view))
    vi.mocked(updatePosHeldCart).mockRejectedValueOnce(
      new TypeError("Lost CAS response")
    )
    await act(async () => {
      await result.current.save(content)
    })
    expect(result.current.reloadRequired).toBe(true)
    await act(async () => {
      await result.current.save(content)
    })
    expect(updatePosHeldCart).toHaveBeenCalledOnce()
    act(() => result.current.adopt({ ...view, version: 2 }))
    expect(result.current.reloadRequired).toBe(false)
  })
  it("keeps resumed edits editable after a definite validation rejection", async () => {
    const { result } = setup()
    act(() => result.current.adopt(view))
    vi.mocked(updatePosHeldCart)
      .mockRejectedValueOnce(
        new ApiRequestError("Correct the memo", 400, "validation_failed")
      )
      .mockResolvedValueOnce({ ...view, version: 2 })
    await act(async () => {
      await result.current.save(content)
    })
    expect(result.current.reloadRequired).toBe(false)
    await act(async () => {
      await result.current.save({ ...content, memo: "corrected" })
    })
    expect(updatePosHeldCart).toHaveBeenLastCalledWith("held", {
      expected_version: 1,
      content: { ...content, memo: "corrected" },
    })
    expect(result.current.active?.version).toBe(2)
  })
})
