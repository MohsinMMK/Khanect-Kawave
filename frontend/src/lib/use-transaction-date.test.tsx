import { act, renderHook, waitFor } from "@testing-library/react"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import type { ReactNode } from "react"
import { afterEach, describe, expect, it, vi } from "vite-plus/test"
import { foundationDateReadiness } from "@/test/transaction-date-fixtures"
import { useTransactionDate } from "./use-transaction-date"
import { fetchTransactionDateReadiness } from "./transaction-date-api"
import { fetchLotSettings, fetchOpenPeriods, fetchPromotions } from "./api"

vi.mock("./transaction-date-api", () => ({
  fetchTransactionDateReadiness: vi.fn(),
}))
vi.mock("./api", () => ({
  fetchOpenPeriods: vi.fn(),
  fetchLotSettings: vi.fn(),
  fetchPromotions: vi.fn(),
}))
afterEach(() => vi.resetAllMocks())
const ready = {
  ...foundationDateReadiness("2026-10-02"),
  can_post_historical: true,
  historical_posting_enabled: true,
}
function setup(
  options: Parameters<typeof useTransactionDate>[1] = { workflow: "purchase" }
) {
  vi.mocked(fetchTransactionDateReadiness).mockResolvedValue(ready)
  vi.mocked(fetchOpenPeriods).mockResolvedValue([
    { id: "p", name: "Period", starts_on: "2026-06-01", ends_on: "2026-10-31" },
  ])
  vi.mocked(fetchPromotions).mockResolvedValue([])
  vi.mocked(fetchLotSettings).mockResolvedValue({
    variant_id: "v",
    lot_tracking: false,
    expiry_tracking: false,
    alert_window_days: 30,
  })
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  return renderHook(() => useTransactionDate("p", options), {
    wrapper: ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    ),
  })
}
async function earlier(view: ReturnType<typeof setup>) {
  await waitFor(() => expect(view.result.current.canPost).toBe(true))
  act(() =>
    view.result.current.setDraft({
      date: "2026-06-15",
      reason: "  Late record  ",
    })
  )
}
describe("business-scoped date admission controls", () => {
  it("keeps legacy omission and allows same-date-envelope replay after readiness advances", async () => {
    const view = setup()
    await waitFor(() => expect(view.result.current.canPost).toBe(true))
    let input: unknown
    act(() => {
      input = view.result.current.prepare()
    })
    expect(input).toEqual({})
    vi.mocked(fetchTransactionDateReadiness).mockResolvedValue({
      ...ready,
      today: "2026-10-03",
      earliest_transaction_date: "2026-10-03",
    })
    await act(async () => view.result.current.refresh())
    expect(view.result.current.prepare()).toEqual({})
  })
  it("retains submitted historical envelope and does not block authoritative replay behind a new cursor", async () => {
    const view = setup()
    await earlier(view)
    const expected = {
      transaction_date: "2026-06-15",
      backdate_reason: "  Late record  ",
    }
    act(() => {
      expect(view.result.current.prepare()).toEqual(expected)
    })
    vi.mocked(fetchTransactionDateReadiness).mockResolvedValue({
      ...ready,
      earliest_transaction_date: "2026-07-01",
    })
    await act(async () => view.result.current.refresh())
    await waitFor(() =>
      expect(view.result.current.state.dateError).toMatch(/earlier/)
    )
    expect(view.result.current.canPost).toBe(true)
    expect(view.result.current.prepare()).toEqual(expected)
    act(() =>
      view.result.current.setDraft({ date: "2026-06-16", reason: "Edited" })
    )
    expect(view.result.current.canPost).toBe(false)
  })
  it("honors server enablement independently of role eligibility", async () => {
    const view = setup()
    await waitFor(() => expect(view.result.current.canPost).toBe(true))
    vi.mocked(fetchTransactionDateReadiness).mockResolvedValue({
      ...ready,
      historical_posting_enabled: false,
    })
    await act(async () => view.result.current.refresh())
    act(() =>
      view.result.current.setDraft({ date: "2026-06-15", reason: "Late" })
    )
    await waitFor(() =>
      expect(view.result.current.rules?.canBackdate).toBe(false)
    )
    expect(view.result.current.canPost).toBe(false)
    expect(view.result.current.state.dateError).toMatch(/not enabled/)
  })
  it("checks enabled lot configuration instead of trusting missing payload lot fields", async () => {
    const view = setup({ workflow: "purchase", variantIds: ["v"] })
    vi.mocked(fetchLotSettings).mockResolvedValue({
      variant_id: "v",
      lot_tracking: true,
      expiry_tracking: false,
      alert_window_days: 30,
    })
    await earlier(view)
    await waitFor(() =>
      expect(view.result.current.state.dateError).toMatch(/Lot or expiry/)
    )
    expect(view.result.current.canPost).toBe(false)
  })
  it("does not infer historical promotion eligibility from a zero-discount current preview", async () => {
    const view = setup({ workflow: "sale" })
    vi.mocked(fetchPromotions).mockResolvedValue([{ id: "ended" }] as Awaited<
      ReturnType<typeof fetchPromotions>
    >)
    await earlier(view)
    await waitFor(() =>
      expect(view.result.current.state.dateError).toMatch(
        /Configured promotions/
      )
    )
    expect(view.result.current.canPost).toBe(false)
  })
  it("requires the exact historical money operation to be enabled", async () => {
    const view = setup({ workflow: "customer_deposit" })
    await waitFor(() => expect(view.result.current.canPost).toBe(true))
    vi.mocked(fetchTransactionDateReadiness).mockResolvedValue({
      ...ready,
      historical_money_operations: [],
    })
    await act(async () => view.result.current.refresh())
    act(() =>
      view.result.current.setDraft({ date: "2026-06-15", reason: "Late" })
    )
    await waitFor(() =>
      expect(view.result.current.state.dateError).toMatch(/money operation/)
    )
    expect(view.result.current.canPost).toBe(false)
  })
  it("leaves unsupported correction forms undated and does not fetch admission metadata", () => {
    const view = setup({})
    expect(view.result.current.canPost).toBe(true)
    expect(fetchTransactionDateReadiness).not.toHaveBeenCalled()
    expect(view.result.current.prepare()).toEqual({})
  })
  it("uses plain words for the default review date and the disabled reason", async () => {
    vi.mocked(fetchTransactionDateReadiness).mockResolvedValue({
      ...ready,
      historical_posting_enabled: false,
    })
    vi.mocked(fetchOpenPeriods).mockResolvedValue([])
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    const view = renderHook(
      () => useTransactionDate("", { workflow: "opening" }),
      {
        wrapper: ({ children }: { children: ReactNode }) => (
          <QueryClientProvider client={client}>{children}</QueryClientProvider>
        ),
      }
    )
    expect(view.result.current.reviewDate).toBe("Today in Qatar when posted")
    await waitFor(() => expect(view.result.current.rules).not.toBeNull())
    expect(view.result.current.rules?.historicalUnsupportedReason).toBe(
      "Historical posting is not enabled for this shop."
    )
  })
})

it("keeps an already-dispatched date/reason envelope unchanged while blocking a newly selected today draft", async () => {
  const view = setup()
  await earlier(view)
  const submitted = {
    transaction_date: "2026-06-15",
    backdate_reason: "  Late record  ",
  }
  act(() => {
    expect(view.result.current.prepare()).toEqual(submitted)
  })
  vi.mocked(fetchTransactionDateReadiness).mockResolvedValue({
    ...ready,
    earliest_transaction_date: "2026-07-01",
  })
  await act(async () => view.result.current.refresh())
  expect(view.result.current.prepare()).toEqual(submitted)
  act(() =>
    view.result.current.setDraft({
      date: ready.today,
      reason: "  Late record  ",
    })
  )
  expect(view.result.current.canPost).toBe(false)
  expect(view.result.current.state.reasonError).toMatch(
    /Clear this retained reason/
  )
  act(() => view.result.current.setDraft({ date: ready.today, reason: "" }))
  expect(view.result.current.canPost).toBe(true)
  expect(view.result.current.prepare()).toEqual({
    transaction_date: ready.today,
  })
})
