import { QueryClient, QueryObserver } from "@tanstack/react-query"
import { beforeEach, describe, expect, it, vi } from "vite-plus/test"

import { prefetchSell } from "./prefetch"
import { keys, refreshAfterPosting } from "./query-keys"

const { fetchSellBootstrap } = vi.hoisted(() => ({
  fetchSellBootstrap: vi.fn(),
}))
vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api")>()),
  fetchSellBootstrap,
  fetchPosQuickKeys: async () => ({}),
}))

const answer = {
  customers: [],
  variants: [],
  services: [],
  open_periods: [],
  cash_sessions: [],
}
const marked = (client: QueryClient) =>
  client.getQueryState(keys.sellVariants)?.isInvalidated

describe("warming Sell", () => {
  beforeEach(() => fetchSellBootstrap.mockReset())

  it("leaves the lists out of date when something was posted meanwhile", async () => {
    const client = new QueryClient()
    fetchSellBootstrap.mockResolvedValueOnce(answer)
    await prefetchSell(client)
    expect(marked(client)).toBe(false)

    await refreshAfterPosting(client)
    let arrive: (value: typeof answer) => void = () => {}
    fetchSellBootstrap.mockReturnValueOnce(
      new Promise<typeof answer>((resolve) => {
        arrive = resolve
      })
    )
    const warming = prefetchSell(client)
    await refreshAfterPosting(client)
    arrive(answer)
    await warming
    expect(marked(client)).toBe(true)
  })

  it("lets an open sale read its own lists when it fails", async () => {
    const client = new QueryClient()
    const read = vi.fn(async () => [])
    const stop = new QueryObserver(client, {
      queryKey: keys.sellVariants,
      queryFn: read,
      initialData: [],
      staleTime: Infinity,
    }).subscribe(() => {})
    await refreshAfterPosting(client)
    expect(read).not.toHaveBeenCalled()
    fetchSellBootstrap.mockRejectedValueOnce(new Error("offline"))
    await prefetchSell(client)
    await vi.waitFor(() => expect(read).toHaveBeenCalledOnce())
    stop()
  })
})
