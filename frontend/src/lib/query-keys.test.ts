import { QueryClient, QueryObserver } from "@tanstack/react-query"
import { describe, expect, it, vi } from "vite-plus/test"
import {
  keys,
  periodRefreshKeys,
  postingRefreshKeys,
  refreshAfterPosting,
} from "./query-keys"
import { businessQueryKey } from "./session-runtime"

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

describe("lot query keys", () => {
  it("sit under the lots prefix so the lots screen invalidations reach them", async () => {
    const client = new QueryClient()
    const queries = [
      keys.lotSettings("variant-1"),
      keys.lotBalances("variant-1"),
      keys.lotRegister("{}"),
    ]
    for (const queryKey of queries) {
      expect(queryKey.slice(0, keys.lots.length)).toEqual(keys.lots)
      // Exactly one business scope prefix, never "business" twice.
      expect(queryKey.filter((part) => part === "business")).toHaveLength(1)
      client.setQueryData(queryKey, [])
    }
    await client.invalidateQueries({ queryKey: keys.lots, refetchType: "none" })
    for (const queryKey of queries)
      expect(client.getQueryState(queryKey)?.isInvalidated).toBe(true)
    client.clear()
  })
})

describe("posting refresh keys", () => {
  const cached = () => [
    keys.inventoryLocations,
    keys.lotBalances("variant-1"),
    keys.transfers,
    keys.stocktake("s1"),
    businessQueryKey(["devices", "transfer-choices"]),
    keys.devices("all"),
    keys.documents("sale"),
    keys.cash,
    keys.sellCash,
    keys.parties,
    keys.homeSummary,
    keys.reports.tb("2026-09-01"),
    keys.reports.stock,
    keys.dueQueue("receivable"),
    keys.purchaseOrders,
    businessQueryKey(["document-balances", "invoice-1"]),
    businessQueryKey(["credit-notes", "invoice-1"]),
    keys.salesWorkPages("open"),
    keys.salesWorkItem("work-1"),
    keys.fulfillmentPreview("invoice-1"),
    keys.claimPages("open"),
  ]

  it("reach registers, stock, lots, till, balances and reports by prefix without listing a key twice or beneath another", async () => {
    const client = new QueryClient()
    for (const queryKey of cached()) client.setQueryData(queryKey, [])
    const unrelated = keys.users
    client.setQueryData(unrelated, [])
    const otherBusiness = [...keys.reports.stock]
    otherBusiness[1] = "another-business"
    client.setQueryData(otherBusiness, [])
    for (const queryKey of postingRefreshKeys())
      await client.invalidateQueries({ queryKey, refetchType: "none" })
    for (const queryKey of cached())
      expect(client.getQueryState(queryKey)?.isInvalidated).toBe(true)
    expect(client.getQueryState(unrelated)?.isInvalidated).toBe(false)
    expect(client.getQueryState(otherBusiness)?.isInvalidated).toBe(false)
    client.clear()

    const list = postingRefreshKeys()
    for (const [index, key] of list.entries())
      for (const [otherIndex, other] of list.entries()) {
        if (index === otherIndex) continue
        const prefix =
          key.length <= other.length &&
          key.every((part, position) => part === other[position])
        expect(prefix).toBe(false)
      }
  })

  it("settles every refresh and reports whether all succeeded", async () => {
    const client = new QueryClient()
    const invalidate = vi
      .spyOn(client, "invalidateQueries")
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValue(undefined)
    await expect(refreshAfterPosting(client)).resolves.toBe(false)
    // A failed refresh does not stop the rest: Sell's three lists are marked,
    // then every key is refreshed.
    expect(invalidate).toHaveBeenCalledTimes(postingRefreshKeys().length + 3)
    invalidate.mockReset().mockResolvedValue(undefined)
    await expect(refreshAfterPosting(client)).resolves.toBe(true)
  })
})

describe("Sell's lists after a posting", () => {
  async function readsAfterPosting(path: string) {
    window.history.pushState(null, "", path)
    const client = new QueryClient()
    const reads: string[] = []
    const lists = {
      variants: keys.sellVariants,
      customers: keys.sellCustomers,
      tills: keys.sellCash,
      cash: keys.cash,
    }
    const stops = Object.entries(lists).map(([name, queryKey]) =>
      new QueryObserver(client, {
        queryKey,
        queryFn: async () => {
          reads.push(name)
          return []
        },
        initialData: [],
        staleTime: Infinity,
      }).subscribe(() => {})
    )
    await refreshAfterPosting(client)
    for (const queryKey of [
      keys.sellVariants,
      keys.sellCustomers,
      keys.sellCash,
    ])
      expect(client.getQueryState(queryKey)?.isInvalidated).toBe(
        path !== "/sell"
      )
    for (const stop of stops) stop()
    client.clear()
    window.history.pushState(null, "", "/")
    return reads.sort()
  }

  it("wait for Sell to open when the posting is on another page", async () => {
    // Money's own till list still reads at once.
    expect(await readsAfterPosting("/money")).toEqual(["cash"])
  })

  it("read at once on the Sell page", async () => {
    expect(await readsAfterPosting("/sell")).toEqual([
      "cash",
      "customers",
      "tills",
      "variants",
    ])
  })
})

describe("period refresh keys", () => {
  it("reach the periods, every report, the ledger and party statements", async () => {
    const client = new QueryClient()
    const reached = [
      keys.periods,
      keys.openPeriods,
      keys.reports.tb("2026-10-31"),
      keys.reports.pnl("2026-10-01", "2026-10-31"),
      keys.reports.bs("2026-10-31"),
      keys.reports.gl("1000", "2026-10-01", "2026-10-31"),
      keys.operationalReport("sales", {}),
      keys.partyStatement("party-1"),
    ]
    for (const queryKey of reached) client.setQueryData(queryKey, [])
    for (const queryKey of periodRefreshKeys())
      await client.invalidateQueries({ queryKey, refetchType: "none" })
    for (const queryKey of reached)
      expect(client.getQueryState(queryKey)?.isInvalidated).toBe(true)
    client.clear()
  })
})
