import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { act, renderHook, waitFor } from "@testing-library/react"
import type { ReactNode } from "react"
import { afterEach, describe, expect, it, vi } from "vite-plus/test"
import { toast } from "sonner"
import { postSale, previewPromotions } from "@/lib/api"
import { ApiRequestError } from "@/lib/http"
import { keys } from "@/lib/query-keys"
import { businessQueryKey, sessionRuntime } from "@/lib/session-runtime"
import type { AuthUser, DocumentView } from "@/lib/types"
import { salesSummaryQueryKey } from "@/features/invoices/invoice-followup-keys"
import type { CartLine, SaleCommand } from "./sale-lines"
import { salePostedQueryKeys, useSalePosting } from "./use-sale-posting"
import { useSaleTotals } from "./use-sale-totals"

vi.mock("@/lib/api", () => ({
  postSale: vi.fn(),
  previewPromotions: vi.fn(),
}))

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), warning: vi.fn(), error: vi.fn() },
}))

const owner: AuthUser = {
  id: "u",
  username: "owner",
  role: "owner",
  current_business: { business_id: "b", display_name: "Shop" },
}

function createWrapper() {
  const client = new QueryClient({
    defaultOptions: { mutations: { retry: false }, queries: { retry: false } },
  })
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  )
  return { client, wrapper }
}

const service: CartLine = {
  key: "s1",
  kind: "service",
  service_id: "service-1",
  label: "Fitting",
  unit_price: "20.00",
  price_source: {
    price: "20.00",
    source_type: "base",
    source_label: "Base",
    price_group_id: null,
  },
  price_overridden: false,
  price_needs_confirmation: false,
}

const command = Object.freeze({
  idempotency_key: "si-1",
  period_id: "p",
  party_id: null,
  memo: null,
  discount_amount: "0.00",
  warranty_policy_id: null,
  promotion_preview_token: "t",
  lines: [],
  settlements: [],
}) as Readonly<SaleCommand>

afterEach(() => {
  vi.mocked(postSale).mockReset()
  vi.mocked(previewPromotions).mockReset()
  sessionRuntime.adopt(null, true)
})

describe("useSaleTotals", () => {
  it("debounces the promotion preview and derives net from it", async () => {
    sessionRuntime.adopt(owner, true)
    vi.mocked(previewPromotions).mockResolvedValue({
      discount: "2.00",
      net: "18.00",
      token: "token",
    })
    const { wrapper } = createWrapper()
    const { result, rerender } = renderHook(
      ({ lines, discount }: { lines: CartLine[]; discount: string }) =>
        useSaleTotals({ lines, partyId: "", discount }),
      { wrapper, initialProps: { lines: [] as CartLine[], discount: "0.00" } }
    )
    expect(result.current.draftGross).toBe("0.00")
    rerender({ lines: [service], discount: "0.00" })
    expect(result.current.draftGross).toBe("20.00")
    expect(result.current.cartSettled).toBe(false)
    expect(previewPromotions).not.toHaveBeenCalled()
    await waitFor(() => expect(result.current.draftNet).toBe("18.00"))
    expect(result.current.cartSettled).toBe(true)
    expect(previewPromotions).toHaveBeenCalledWith({
      party_id: null,
      lines: [{ item_kind: "service", item_id: "service-1", gross: "20.00" }],
    })
    rerender({ lines: [service], discount: "5" })
    expect(result.current.draftNet).toBe("15.00")
    // The POS never sends its manual discount to the preview.
    await new Promise((resolve) => setTimeout(resolve, 350))
    expect(previewPromotions).toHaveBeenCalledTimes(1)
  })

  it("sends editor line and manual discounts to the preview and nets them", async () => {
    sessionRuntime.adopt(owner, true)
    vi.mocked(previewPromotions).mockResolvedValue({
      discount: "2.00",
      net: "18.00",
      token: "token",
      promotions_applied: false,
      promotions_replaced_by: "line_discount",
    })
    const { wrapper } = createWrapper()
    const discounted: CartLine = { ...service, discount_percent: "25.00" }
    const { result } = renderHook(
      () =>
        useSaleTotals({
          lines: [discounted],
          partyId: "customer-1",
          discount: "1.00",
          previewManualDiscount: true,
        }),
      { wrapper }
    )
    await waitFor(() => expect(result.current.draftNet).toBe("14.00"))
    expect(result.current.lineDiscount).toBe("5.00")
    expect(previewPromotions).toHaveBeenCalledWith({
      party_id: "customer-1",
      lines: [
        {
          item_kind: "service",
          item_id: "service-1",
          gross: "20.00",
          discount_percent: "25.00",
        },
      ],
      manual_discount_amount: "1.00",
    })
  })
})

describe("useSalePosting", () => {
  const posted = { id: "doc-1", doc_number: "INV-1" } as DocumentView

  function renderPosting() {
    sessionRuntime.adopt(owner, true)
    const { client, wrapper } = createWrapper()
    const callbacks = {
      onGuardChange: vi.fn(),
      onRejected: vi.fn(),
      onPosted: vi.fn(),
    }
    const hook = renderHook(() => useSalePosting(callbacks), { wrapper })
    return { client, callbacks, hook }
  }

  it("retains the exact command after an uncertain outcome and resends it", async () => {
    vi.mocked(postSale).mockRejectedValueOnce(new TypeError("network"))
    const { callbacks, hook } = renderPosting()
    const prepare = vi.fn(() => ({
      command,
      review: [{ label: "Customer", value: "Walk-in" }],
    }))
    act(() => hook.result.current.submit(prepare))
    await waitFor(() => expect(hook.result.current.uncertain).toBe(true))
    expect(hook.result.current.attemptedReview).toEqual([
      { label: "Customer", value: "Walk-in" },
    ])
    expect(hook.result.current.isRetained()).toBe(true)
    expect(callbacks.onGuardChange).toHaveBeenLastCalledWith(true)
    expect(callbacks.onRejected).not.toHaveBeenCalled()

    vi.mocked(postSale).mockResolvedValueOnce(posted)
    act(() => hook.result.current.submit(prepare))
    await waitFor(() => expect(callbacks.onPosted).toHaveBeenCalledWith(posted))
    expect(prepare).toHaveBeenCalledOnce()
    expect(vi.mocked(postSale).mock.calls[1][0]).toBe(command)
    expect(hook.result.current.uncertain).toBe(false)
    expect(hook.result.current.isRetained()).toBe(false)
  })

  it("releases the command after a definite rejection", async () => {
    const rejection = new ApiRequestError("Period closed", 409, "period_closed")
    vi.mocked(postSale).mockRejectedValueOnce(rejection)
    const { callbacks, hook } = renderPosting()
    act(() => hook.result.current.submit(() => ({ command, review: [] })))
    await waitFor(() =>
      expect(callbacks.onRejected).toHaveBeenCalledWith(rejection)
    )
    expect(hook.result.current.uncertain).toBe(false)
    expect(hook.result.current.attemptedReview).toBeNull()
    expect(hook.result.current.isRetained()).toBe(false)
    expect(callbacks.onGuardChange).toHaveBeenLastCalledWith(false)
  })

  it("keeps an earlier uncertainty when a later response is a rejection", async () => {
    vi.mocked(postSale)
      .mockRejectedValueOnce(new TypeError("network"))
      .mockRejectedValueOnce(new ApiRequestError("Conflict", 409, "conflict"))
    const { callbacks, hook } = renderPosting()
    act(() => hook.result.current.submit(() => ({ command, review: [] })))
    await waitFor(() => expect(hook.result.current.uncertain).toBe(true))
    act(() => hook.result.current.submit(() => null))
    await waitFor(() => expect(postSale).toHaveBeenCalledTimes(2))
    await waitFor(() => expect(hook.result.current.isPending).toBe(false))
    expect(hook.result.current.uncertain).toBe(true)
    expect(callbacks.onRejected).not.toHaveBeenCalled()
  })

  it.each(["pos_held_cart_changed", "pos_held_cart_closed"])(
    "ends an uncertain attempt on a later %s conflict so the cart can reload",
    async (code) => {
      const conflict = new ApiRequestError("Held cart", 409, code)
      vi.mocked(postSale)
        .mockRejectedValueOnce(new TypeError("network"))
        .mockRejectedValueOnce(conflict)
      const { callbacks, hook } = renderPosting()
      act(() => hook.result.current.submit(() => ({ command, review: [] })))
      await waitFor(() => expect(hook.result.current.uncertain).toBe(true))
      act(() => hook.result.current.submit(() => null))
      await waitFor(() =>
        expect(callbacks.onRejected).toHaveBeenCalledWith(conflict)
      )
      expect(vi.mocked(postSale).mock.calls[1][0]).toBe(command)
      expect(hook.result.current.uncertain).toBe(false)
      expect(hook.result.current.isRetained()).toBe(false)
    }
  )

  it("does not dispatch when preparation is cancelled", () => {
    const { hook } = renderPosting()
    act(() => hook.result.current.submit(() => null))
    expect(postSale).not.toHaveBeenCalled()
    expect(hook.result.current.isRetained()).toBe(false)
  })

  it("treats a malformed success as uncertain", async () => {
    vi.mocked(postSale).mockResolvedValueOnce({} as DocumentView)
    const { callbacks, hook } = renderPosting()
    act(() => hook.result.current.submit(() => ({ command, review: [] })))
    await waitFor(() => expect(hook.result.current.uncertain).toBe(true))
    expect(callbacks.onPosted).not.toHaveBeenCalled()
  })

  it("refreshes registers, stock, till and balances after success", async () => {
    vi.mocked(postSale).mockResolvedValueOnce(posted)
    const { client, callbacks, hook } = renderPosting()
    const invalidate = vi.spyOn(client, "invalidateQueries")
    act(() => hook.result.current.submit(() => ({ command, review: [] })))
    await waitFor(() => expect(callbacks.onPosted).toHaveBeenCalled())
    await waitFor(() =>
      expect(invalidate).toHaveBeenCalledTimes(salePostedQueryKeys().length)
    )
    expect(invalidate).toHaveBeenCalledWith({
      queryKey: businessQueryKey(["documents"]),
    })
  })

  it("reports a posted sale as a success, never an error, when the refresh fails", async () => {
    vi.mocked(postSale).mockResolvedValueOnce(posted)
    const { client, callbacks, hook } = renderPosting()
    vi.mocked(toast.success).mockClear()
    vi.mocked(toast.warning).mockClear()
    vi.mocked(toast.error).mockClear()
    vi.spyOn(client, "invalidateQueries").mockRejectedValue(
      new Error("refresh failed")
    )
    act(() => hook.result.current.submit(() => ({ command, review: [] })))
    await waitFor(() => expect(callbacks.onPosted).toHaveBeenCalledWith(posted))
    await waitFor(() => expect(toast.warning).toHaveBeenCalledOnce())
    expect(toast.success).toHaveBeenCalledWith("Sale INV-1 complete")
    expect(toast.warning).toHaveBeenCalledWith(
      "Sale saved. Reload the page to see the latest totals."
    )
    expect(toast.error).not.toHaveBeenCalled()
  })

  it("marks the business-scoped invoice totals, registers and reports stale", async () => {
    vi.mocked(postSale).mockResolvedValueOnce(posted)
    const { client, callbacks, hook } = renderPosting()
    const seeded = [
      salesSummaryQueryKey({}),
      keys.documentPages("invoices"),
      keys.devicePages("all"),
      keys.dueQueue("receivables"),
      keys.reports.ar,
    ]
    for (const queryKey of seeded)
      client.setQueryData(queryKey, { seeded: true })
    act(() => hook.result.current.submit(() => ({ command, review: [] })))
    await waitFor(() => expect(callbacks.onPosted).toHaveBeenCalled())
    await waitFor(() =>
      expect(
        seeded.map(
          (queryKey) => client.getQueryState(queryKey)?.isInvalidated ?? false
        )
      ).toEqual(seeded.map(() => true))
    )
  })
})
