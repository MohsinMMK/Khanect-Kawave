import type { QueryClient } from "@tanstack/react-query"

import { fetchSellStock } from "./api"
import { keys, noteSellChange, postingRefreshKeys } from "./query-keys"
import { STALE } from "./query-policy"
import type { SellVariant } from "./types"

/**
 * Updates the till's item list after a sale it posted: only the units of the
 * items the sale moved stock for (its lines, the phones it sold and the
 * ingredients its recipes used), read from `/api/pos/sell-stock`, instead of
 * reading every item again.
 *
 * The patch keeps the time of the last whole read, and when that read is
 * older than `STALE.route` the whole list is read again as well, so a busy
 * till still picks up other tills' sales, price and sold-out changes at least
 * that often. When the update fails, the whole list is read again as after
 * any other posting. When two sales overlap, or a whole read is already on
 * its way, the answer is not applied and the whole list is read again
 * instead.
 */
let latestPatch = 0

async function patchSellStock(
  queryClient: QueryClient,
  documentId: string
): Promise<void> {
  const patch = ++latestPatch
  try {
    const moved = await fetchSellStock(documentId)
    // Another sale started while this answer was on its way. Its answer
    // covers only its own items, and this one may be older than it, so
    // neither can be trusted for the other's items: read the whole list.
    // The same applies when a whole read is already on its way (a resumed
    // order, the item-left check): it may have started before this sale and
    // would land after the patch with the old units. Reading again replaces
    // it with one that starts now.
    if (
      patch !== latestPatch ||
      queryClient.isFetching({ queryKey: keys.sellVariants }) > 0
    ) {
      await queryClient.invalidateQueries({ queryKey: keys.sellVariants })
      return
    }
    const units = new Map(moved.map((row) => [row.variant_id, row.on_hand]))
    const lastWholeRead =
      queryClient.getQueryState(keys.sellVariants)?.dataUpdatedAt ?? 0
    queryClient.setQueriesData<SellVariant[]>(
      { queryKey: keys.sellVariants },
      (list) =>
        list?.map((variant) =>
          units.has(variant.id)
            ? { ...variant, on_hand: units.get(variant.id) ?? null }
            : variant
        ),
      { updatedAt: lastWholeRead }
    )
    if (Date.now() - lastWholeRead > STALE.route)
      await queryClient.invalidateQueries({ queryKey: keys.sellVariants })
  } catch {
    await queryClient.invalidateQueries({ queryKey: keys.sellVariants })
  }
}

/**
 * `refreshAfterPosting` for a sale: the same refresh, except that the till's
 * item list has only the moved items' units updated (`patchSellStock`). Every
 * other posting still reads the whole list again, since a purchase, return,
 * count or transfer can change any item. Resolves true only when every
 * refresh succeeded.
 */
export async function refreshAfterSale(
  queryClient: QueryClient,
  documentId: string
): Promise<boolean> {
  noteSellChange()
  const sellVariants = JSON.stringify(keys.sellVariants)
  const results = await Promise.allSettled([
    ...postingRefreshKeys()
      .filter((queryKey) => JSON.stringify(queryKey) !== sellVariants)
      .map((queryKey) => queryClient.invalidateQueries({ queryKey })),
    patchSellStock(queryClient, documentId),
  ])
  return results.every((result) => result.status === "fulfilled")
}
