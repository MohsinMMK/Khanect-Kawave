import { useQuery } from "@tanstack/react-query"

import { fetchOriginReturns } from "@/lib/api"

export function useOriginReturnDocuments(originId: string) {
  return useQuery({
    queryKey: ["documents", "returns", originId],
    queryFn: () => fetchOriginReturns(originId),
    enabled: Boolean(originId),
  })
}
