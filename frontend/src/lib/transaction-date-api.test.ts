import { afterEach, describe, expect, it, vi } from "vite-plus/test"
import { apiRequest } from "./http"
import { foundationDateReadiness } from "@/test/transaction-date-fixtures"
import { fetchTransactionDateReadiness } from "./transaction-date-api"

vi.mock("./http", () => ({ apiRequest: vi.fn() }))
afterEach(() => vi.resetAllMocks())
describe("frozen v1 readiness decoder", () => {
  it("reads authenticated readiness from the existing business-scoped HTTP transport", async () => {
    const response = foundationDateReadiness("2026-10-02")
    vi.mocked(apiRequest).mockResolvedValue(response)
    expect(await fetchTransactionDateReadiness()).toEqual(response)
    expect(apiRequest).toHaveBeenCalledWith("GET", "/api/transaction-date")
  })
  it.each([
    { timezone: "UTC" },
    { today: "2026-02-29" },
    { today: ["2026-10-02"] },
    { earliest_transaction_date: "bad" },
    { can_post_historical: "true" },
    { historical_posting_enabled: undefined },
    { reason_max_length: 5000 },
    { reason_length_unit: "bytes" },
    { historical_money_operations: ["expense"] },
  ])(
    "fails closed for unknown or malformed admission metadata %j",
    async (patch) => {
      vi.mocked(apiRequest).mockResolvedValue({
        ...foundationDateReadiness("2026-10-02"),
        ...patch,
      })
      await expect(fetchTransactionDateReadiness()).rejects.toThrow(
        /unavailable/
      )
    }
  )
})
