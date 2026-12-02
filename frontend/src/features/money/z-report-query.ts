import { useQuery } from "@tanstack/react-query"

import { fetchCashZReport } from "@/lib/api"
import { keys } from "@/lib/query-keys"

/** The till's Z report: final once closed, the shift so far while open. */
export function useZReport(sessionId: string | null, enabled = true) {
  return useQuery({
    queryKey: keys.cashZReport(sessionId ?? "none"),
    queryFn: () => fetchCashZReport(sessionId!),
    enabled: Boolean(sessionId) && enabled,
  })
}
