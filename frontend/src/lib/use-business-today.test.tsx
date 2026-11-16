import { renderHook, waitFor } from "@testing-library/react"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import type { ReactNode } from "react"
import { afterEach, describe, expect, it, vi } from "vite-plus/test"
import { foundationDateReadiness } from "@/test/transaction-date-fixtures"
import { shopToday } from "./shop-time"
import { fetchTransactionDateReadiness } from "./transaction-date-api"
import { useBusinessToday } from "./use-business-today"

vi.mock("./transaction-date-api", () => ({
  fetchTransactionDateReadiness: vi.fn(),
}))
afterEach(() => vi.resetAllMocks())

function setup(options?: Parameters<typeof useBusinessToday>[0]) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  return renderHook(() => useBusinessToday(options), {
    wrapper: ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    ),
  })
}

describe("useBusinessToday", () => {
  it("returns the server's business date, not the device clock", async () => {
    vi.mocked(fetchTransactionDateReadiness).mockResolvedValue(
      foundationDateReadiness("2026-01-15")
    )
    const view = setup()
    expect(view.result.current).toBeNull()
    await waitFor(() => expect(view.result.current).toBe("2026-01-15"))
  })

  it("asks nothing and stays empty while disabled", () => {
    const view = setup({ enabled: false })
    expect(view.result.current).toBeNull()
    expect(fetchTransactionDateReadiness).not.toHaveBeenCalled()
  })

  it("falls back to the shop-zone date when the server cannot answer", async () => {
    vi.mocked(fetchTransactionDateReadiness).mockRejectedValue(
      new Error("The date rules are unavailable. Reload and try again.")
    )
    const view = setup()
    await waitFor(() => expect(view.result.current).toBe(shopToday()))
  })
})
