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
  it("releases a lost consumed or discarded create replay, preserving local content for a fresh hold", async () => {
    for (const status of ["consumed", "discarded"] as const) {
      const { result, guard } = setup()
      const localContent = structuredClone(content)
      vi.mocked(createPosHeldCart)
        .mockRejectedValueOnce(new TypeError("Lost response"))
        .mockResolvedValueOnce({ ...view, status, version: 2 })
        .mockResolvedValueOnce({ ...view, id: "new-held" })
      await act(async () => {
        await result.current.save(localContent)
      })
      expect(result.current.uncertain).toBe(true)
      let saved: PosHeldCartView | null = view
      await act(async () => {
        saved = await result.current.save(localContent)
      })
      expect(saved).toBeNull()
      expect(localContent).toEqual(content)
      expect(result.current.active).toBeNull()
      expect(result.current.pending).toBe(false)
      expect(result.current.uncertain).toBe(false)
      expect(result.current.reloadRequired).toBe(false)
      expect(result.current.isRetained()).toBe(false)
      expect(guard).toHaveBeenLastCalledWith(false)
      expect(result.current.error).toBeInstanceOf(Error)
      expect((result.current.error as Error).message).toBe(
        `This held sale was already ${status === "consumed" ? "completed" : "discarded"} on another screen. Your items are still here. You can carry on or clear the sale.`
      )
      expect(vi.mocked(createPosHeldCart).mock.calls[1]).toEqual(
        vi.mocked(createPosHeldCart).mock.calls[0]
      )
      await act(async () => {
        await result.current.save({ ...localContent, memo: "carry on" })
      })
      expect(result.current.active?.id).toBe("new-held")
      expect(result.current.error).toBeNull()
      expect(
        vi.mocked(createPosHeldCart).mock.calls[2]?.[0].idempotency_key
      ).not.toBe(
        vi.mocked(createPosHeldCart).mock.calls[0]?.[0].idempotency_key
      )
    }
  })
  it("detaches an acknowledged consumed or discarded update without clearing local content or requiring reload", async () => {
    for (const status of ["consumed", "discarded"] as const) {
      const { result, guard } = setup()
      act(() => result.current.adopt(view))
      vi.mocked(updatePosHeldCart).mockResolvedValueOnce({
        ...view,
        status,
        version: 2,
      })
      const localContent = { ...content, memo: "local changes" }
      await act(async () => {
        expect(await result.current.save(localContent)).toBeNull()
      })
      expect(localContent.memo).toBe("local changes")
      expect(result.current.active).toBeNull()
      expect(result.current.uncertain).toBe(false)
      expect(result.current.reloadRequired).toBe(false)
      expect(result.current.isRetained()).toBe(false)
      expect(guard).toHaveBeenLastCalledWith(false)
    }
  })
  it("keeps a malformed replay uncertain until a valid acknowledgement arrives", async () => {
    const { result, guard } = setup()
    vi.mocked(createPosHeldCart)
      .mockRejectedValueOnce(new TypeError("Lost response"))
      .mockResolvedValueOnce({ ...view, status: "discarded", version: 0 })
    await act(async () => {
      await result.current.save(content)
    })
    await act(async () => {
      await result.current.save(content)
    })
    expect(result.current.uncertain).toBe(true)
    expect(result.current.isRetained()).toBe(true)
    expect(guard).toHaveBeenLastCalledWith(true)
  })
  it("releases a closed PUT for checkout and a fresh hold while preserving local content", async () => {
    const { result, guard } = setup()
    const localContent = { ...structuredClone(content), memo: "local changes" }
    const originalContent = structuredClone(localContent)
    vi.mocked(createPosHeldCart)
      .mockResolvedValueOnce(view)
      .mockResolvedValueOnce({ ...view, id: "new-held" })
    await act(async () => {
      await result.current.save(content)
    })
    vi.mocked(updatePosHeldCart).mockRejectedValueOnce(
      new ApiRequestError("Held sale closed", 409, "pos_held_cart_closed")
    )
    await act(async () => {
      expect(await result.current.save(localContent)).toBeNull()
    })
    expect(updatePosHeldCart).toHaveBeenCalledExactlyOnceWith("held", {
      expected_version: 1,
      content: originalContent,
    })
    expect(localContent).toEqual(originalContent)
    expect(result.current.active).toBeNull()
    expect(result.current.pending).toBe(false)
    expect(result.current.uncertain).toBe(false)
    expect(result.current.reloadRequired).toBe(false)
    expect(result.current.isRetained()).toBe(false)
    expect(guard).toHaveBeenLastCalledWith(false)
    expect((result.current.error as Error).message).toBe(
      "This held sale was already completed or discarded on another screen. Your items are still here. You can carry on or clear the sale."
    )
    await act(async () => {
      expect(await result.current.save(localContent)).toEqual({
        ...view,
        id: "new-held",
      })
    })
    expect(createPosHeldCart).toHaveBeenCalledTimes(2)
    expect(vi.mocked(createPosHeldCart).mock.calls[1]?.[0]).toEqual({
      idempotency_key: expect.any(String),
      content: originalContent,
    })
    expect(
      vi.mocked(createPosHeldCart).mock.calls[1]?.[0].idempotency_key
    ).not.toBe(vi.mocked(createPosHeldCart).mock.calls[0]?.[0].idempotency_key)
    expect(updatePosHeldCart).toHaveBeenCalledOnce()
    expect(result.current.active?.id).toBe("new-held")
    expect(result.current.error).toBeNull()
  })
  it("still requires reload for a stale PUT without detaching the held sale", async () => {
    const { result, guard } = setup()
    act(() => result.current.adopt(view))
    const failure = new ApiRequestError(
      "Changed elsewhere",
      409,
      "pos_held_cart_changed"
    )
    vi.mocked(updatePosHeldCart).mockRejectedValueOnce(failure)
    await act(async () => {
      expect(await result.current.save(content)).toBeNull()
    })
    expect(result.current.active).toEqual(view)
    expect(result.current.reloadRequired).toBe(true)
    expect(result.current.error).toBe(failure)
    expect(guard).toHaveBeenLastCalledWith(false)
    await act(async () => {
      expect(await result.current.save(content)).toBeNull()
    })
    expect(updatePosHeldCart).toHaveBeenCalledOnce()
    expect(createPosHeldCart).not.toHaveBeenCalled()
  })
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
  it("releases a definite rejection for local correction and a new attempt", async () => {
    for (const code of [
      "validation_failed",
      "pos_held_cart_service_quantity_invalid",
    ]) {
      const { result } = setup()
      vi.mocked(createPosHeldCart)
        .mockRejectedValueOnce(new ApiRequestError("Rejected", 400, code))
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
    }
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
  it("keeps resumed edits editable after a definite rejection", async () => {
    for (const code of [
      "validation_failed",
      "pos_held_cart_service_quantity_invalid",
    ]) {
      const { result } = setup()
      act(() => result.current.adopt(view))
      vi.mocked(updatePosHeldCart)
        .mockRejectedValueOnce(
          new ApiRequestError("Correct the held sale", 400, code)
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
    }
  })
})
