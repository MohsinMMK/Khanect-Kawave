import { businessQueryKey } from "@/lib/session-runtime"
import { useQuery } from "@tanstack/react-query"

import { fetchOriginReturns } from "@/lib/api"

export function useOriginReturnDocuments(originId: string) {
  return useQuery({
    queryKey: businessQueryKey(["documents", "returns", originId]),
    queryFn: () => fetchOriginReturns(originId),
    enabled: Boolean(originId),
  })
}
