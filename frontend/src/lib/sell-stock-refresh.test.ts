import { QueryClient } from "@tanstack/react-query"
import { afterEach, describe, expect, it, vi } from "vite-plus/test"
import { fetchSellStock } from "@/lib/api"
import { keys } from "./query-keys"
import { refreshAfterSale } from "./sell-stock-refresh"
import type { SellVariant } from "./types"

vi.mock("@/lib/api", () => ({ fetchSellStock: vi.fn() }))

function item(id: string, onHand: string | null): SellVariant {
  return { id, on_hand: onHand } as SellVariant
}

describe("refreshAfterSale", () => {
  afterEach(() => vi.mocked(fetchSellStock).mockReset())

  it("updates only the moved items' units and refreshes the rest", async () => {
    const client = new QueryClient()
    const read = Date.now() - 1_000
    client.setQueryData(
      keys.sellVariants,
      [item("juice", "5.0000"), item("milk", "10.0000"), item("latte", null)],
      { updatedAt: read }
    )
    client.setQueryData(keys.cash, [])
    vi.mocked(fetchSellStock).mockResolvedValue([
      { variant_id: "juice", on_hand: "4.0000" },
      { variant_id: "milk", on_hand: "9.6000" },
      // An item the till no longer lists is ignored.
      { variant_id: "gone", on_hand: "1.0000" },
    ])

    await expect(refreshAfterSale(client, "sale-1")).resolves.toBe(true)

    expect(fetchSellStock).toHaveBeenCalledWith("sale-1")
    expect(client.getQueryData(keys.sellVariants)).toEqual([
      item("juice", "4.0000"),
      item("milk", "9.6000"),
      item("latte", null),
    ])
    // The list is patched, not marked for a whole new read, and keeps the
    // time of its last whole read.
    expect(client.getQueryState(keys.sellVariants)?.isInvalidated).toBe(false)
    expect(client.getQueryState(keys.sellVariants)?.dataUpdatedAt).toBe(read)
    expect(client.getQueryState(keys.cash)?.isInvalidated).toBe(true)
    client.clear()
  })

  it("also reads the whole list again once its last whole read is old", async () => {
    const client = new QueryClient()
    client.setQueryData(keys.sellVariants, [item("juice", "5.0000")], {
      updatedAt: Date.now() - 31_000,
    })
    vi.mocked(fetchSellStock).mockResolvedValue([
      { variant_id: "juice", on_hand: "4.0000" },
    ])

    await expect(refreshAfterSale(client, "sale-1")).resolves.toBe(true)

    expect(client.getQueryData(keys.sellVariants)).toEqual([
      item("juice", "4.0000"),
    ])
    expect(client.getQueryState(keys.sellVariants)?.isInvalidated).toBe(true)
    client.clear()
  })

  it("keeps the later sale's units when an earlier answer arrives last", async () => {
    const client = new QueryClient()
    client.setQueryData(keys.sellVariants, [item("juice", "5.0000")])
    let answerFirst: (
      rows: { variant_id: string; on_hand: string }[]
    ) => void = () => {}
    vi.mocked(fetchSellStock)
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            answerFirst = resolve
          })
      )
      .mockResolvedValueOnce([{ variant_id: "juice", on_hand: "3.0000" }])

    const first = refreshAfterSale(client, "sale-1")
    await refreshAfterSale(client, "sale-2")
    answerFirst([{ variant_id: "juice", on_hand: "4.0000" }])
    await first

    expect(client.getQueryData(keys.sellVariants)).toEqual([
      item("juice", "3.0000"),
    ])
    expect(client.getQueryState(keys.sellVariants)?.isInvalidated).toBe(true)
    client.clear()
  })

  it("reads the whole list again when two sales of different items overlap", async () => {
    const client = new QueryClient()
    client.setQueryData(
      keys.sellVariants,
      [item("juice", "5.0000"), item("milk", "10.0000")],
      { updatedAt: Date.now() }
    )
    let answerFirst: (
      rows: { variant_id: string; on_hand: string }[]
    ) => void = () => {}
    vi.mocked(fetchSellStock)
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            answerFirst = resolve
          })
      )
      .mockResolvedValueOnce([{ variant_id: "milk", on_hand: "9.0000" }])

    // Sale 1 (juice) is still waiting for its answer when sale 2 (milk) posts.
    const first = refreshAfterSale(client, "sale-1")
    const second = refreshAfterSale(client, "sale-2")
    answerFirst([{ variant_id: "juice", on_hand: "4.0000" }])
    await Promise.all([first, second])

    // Juice's new count was not applied from the superseded answer, so the
    // whole list is marked for a new read rather than left showing 5.
    expect(client.getQueryState(keys.sellVariants)?.isInvalidated).toBe(true)
    client.clear()
  })

  it("reads the whole list again when a whole read is already on its way", async () => {
    const client = new QueryClient()
    client.setQueryData(keys.sellVariants, [item("juice", "5.0000")])
    // A read that started before the sale (a resumed order, say) and will
    // land after the patch with the old units.
    let finish: (list: SellVariant[]) => void = () => {}
    const before = client.fetchQuery({
      queryKey: keys.sellVariants,
      queryFn: () =>
        new Promise<SellVariant[]>((resolve) => {
          finish = resolve
        }),
      staleTime: 0,
    })
    vi.mocked(fetchSellStock).mockResolvedValue([
      { variant_id: "juice", on_hand: "4.0000" },
    ])

    await expect(refreshAfterSale(client, "sale-1")).resolves.toBe(true)

    // Not patched under the read in flight: the list is read again instead.
    expect(client.getQueryState(keys.sellVariants)?.isInvalidated).toBe(true)
    finish([item("juice", "5.0000")])
    await before
    client.clear()
  })

  it("reads the whole list again when the update fails", async () => {
    const client = new QueryClient()
    client.setQueryData(keys.sellVariants, [item("juice", "5.0000")])
    vi.mocked(fetchSellStock).mockRejectedValue(new Error("offline"))

    await expect(refreshAfterSale(client, "sale-1")).resolves.toBe(true)

    expect(client.getQueryState(keys.sellVariants)?.isInvalidated).toBe(true)
    expect(client.getQueryData(keys.sellVariants)).toEqual([
      item("juice", "5.0000"),
    ])
    client.clear()
  })
})
