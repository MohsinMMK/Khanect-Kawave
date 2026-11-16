import { useQuery } from "@tanstack/react-query"

import { shopToday } from "@/lib/shop-time"
import { keys } from "@/lib/query-keys"
import { fetchTransactionDateReadiness } from "@/lib/transaction-date-api"

/**
 * The shop's business date as the server sees it (`GET /api/transaction-date`,
 * open to every role), shared with the date rules through
 * `keys.transactionDate`. Use it to seed defaults such as the accounting
 * period or report presets, never the device clock.
 *
 * Null while it loads or when `enabled` is false. If the server cannot answer,
 * the shop-zone date on this device stands in, so a default can still be
 * offered; the server still checks every posted date.
 */
export function useBusinessToday({
  enabled = true,
}: { enabled?: boolean } = {}): string | null {
  const readiness = useQuery({
    queryKey: keys.transactionDate,
    queryFn: fetchTransactionDateReadiness,
    enabled,
  })
  if (readiness.data) return readiness.data.today
  if (enabled && readiness.isError) return shopToday()
  return null
}
