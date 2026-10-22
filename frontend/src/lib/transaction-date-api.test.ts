import { afterEach, describe, expect, it, vi } from "vite-plus/test"
import { apiRequest } from "./http"
import { foundationDateReadiness } from "@/test/transaction-date-fixtures"
import { fetchTransactionDateReadiness } from "./transaction-date-api"
import { setShopLocation } from "./shop-location"

vi.mock("./http", () => ({ apiRequest: vi.fn() }))
afterEach(() => {
  vi.resetAllMocks()
  setShopLocation(null)
})
describe("frozen v1 readiness decoder", () => {
  it("reads authenticated readiness from the business-scoped transport and fails closed for unknown or malformed admission metadata", async () => {
    const response = foundationDateReadiness("2026-10-02")
    vi.mocked(apiRequest).mockResolvedValue(response)
    expect(await fetchTransactionDateReadiness()).toEqual(response)
    expect(apiRequest).toHaveBeenCalledWith("GET", "/api/transaction-date")

    const patches = [
      { timezone: "UTC" },
      { today: "2026-02-29" },
      { today: ["2026-10-02"] },
      { earliest_transaction_date: "bad" },
      { can_post_historical: "true" },
      { historical_posting_enabled: undefined },
      { reason_max_length: 5000 },
      { reason_length_unit: "bytes" },
      { historical_money_operations: ["expense"] },
    ]
    for (const patch of patches) {
      vi.mocked(apiRequest).mockResolvedValue({
        ...foundationDateReadiness("2026-10-02"),
        ...patch,
      })
      await expect(
        fetchTransactionDateReadiness(),
        JSON.stringify(patch)
      ).rejects.toThrow(/unavailable/)
    }
  })

  it("accepts the signed-in shop's own zone outside Qatar", async () => {
    setShopLocation({
      country_code: "IN",
      time_zone: "Asia/Kolkata",
      base_currency: "INR",
      money_scale: 2,
    })
    const response = {
      ...foundationDateReadiness("2026-10-02"),
      timezone: "Asia/Kolkata",
    }
    vi.mocked(apiRequest).mockResolvedValue(response)
    expect(await fetchTransactionDateReadiness()).toEqual(response)
    vi.mocked(apiRequest).mockResolvedValue(
      foundationDateReadiness("2026-10-02")
    )
    await expect(fetchTransactionDateReadiness()).rejects.toThrow(/unavailable/)
  })
})
