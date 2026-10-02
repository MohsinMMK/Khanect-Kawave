import { QueryClient } from "@tanstack/react-query"

import { QUERY_DEFAULTS } from "@/lib/query-policy"

export function createAppQueryClient() {
  return new QueryClient({
    defaultOptions: {
      queries: QUERY_DEFAULTS,
    },
  })
}
