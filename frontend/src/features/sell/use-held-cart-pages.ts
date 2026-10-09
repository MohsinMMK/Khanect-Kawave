import { useInfiniteQuery } from "@tanstack/react-query"
import { fetchPosHeldCartPage } from "@/lib/api"
import { keys } from "@/lib/query-keys"

export function useHeldCartPages(enabled: boolean) {
  return useInfiniteQuery({
    queryKey: keys.posHeldCarts,
    queryFn: ({ pageParam }) => fetchPosHeldCartPage(pageParam),
    initialPageParam: null as string | null,
    getNextPageParam: (page) => page.next_cursor ?? undefined,
    enabled,
  })
}
