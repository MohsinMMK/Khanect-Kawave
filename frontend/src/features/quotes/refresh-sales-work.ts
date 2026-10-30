import type { QueryClient } from "@tanstack/react-query"

import { businessQueryKey } from "@/lib/session-runtime"

/** Refreshes the Quotes register: its pages and its stage totals. */
export function refreshSalesWorkRegister(queryClient: QueryClient) {
  return Promise.all([
    queryClient.invalidateQueries({
      queryKey: businessQueryKey(["sales-work", "pages"]),
    }),
    queryClient.invalidateQueries({
      queryKey: businessQueryKey(["sales-work", "summary"]),
    }),
  ])
}
