import { useQuery } from "@tanstack/react-query"

import { fetchKitchenBoard } from "@/lib/api"
import { useOrdersAreLive } from "@/lib/live-orders"
import { keys } from "@/lib/query-keys"

/** How often to look while live updates do not arrive. */
const REFRESH_MS = 30_000

/** The tickets still with the kitchen, wherever the person is in the app. */
export function useOpenTickets(enabled: boolean) {
  const live = useOrdersAreLive()
  return useQuery({
    queryKey: [...keys.kitchen, "all"],
    queryFn: () => fetchKitchenBoard(undefined),
    enabled,
    refetchInterval: live ? false : REFRESH_MS,
  }).data?.open
}
