import { QueryClient } from "@tanstack/react-query"
import { describe, expect, it } from "vite-plus/test"
import { keys } from "./query-keys"

describe("Sell till query scope", () => {
  it("refreshes Sell under the cash prefix without invalidating another business", async () => {
    const client = new QueryClient()
    const otherBusiness = [...keys.sellCash]
    otherBusiness[1] = "another-business"
    client.setQueryData(keys.cash, [])
    client.setQueryData(keys.sellCash, [])
    client.setQueryData(otherBusiness, [])
    expect(keys.sellCash.slice(0, keys.cash.length)).toEqual(keys.cash)
    await client.invalidateQueries({ queryKey: keys.cash, refetchType: "none" })
    expect(client.getQueryState(keys.cash)?.isInvalidated).toBe(true)
    expect(client.getQueryState(keys.sellCash)?.isInvalidated).toBe(true)
    expect(client.getQueryState(otherBusiness)?.isInvalidated).toBe(false)
    client.clear()
  })
})
