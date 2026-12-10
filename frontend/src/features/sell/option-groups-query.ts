import { queryOptions } from "@tanstack/react-query"
import { fetchOptionGroups } from "@/lib/api"
import { keys } from "@/lib/query-keys"

/** The made-to-order items' add-on groups, read again after half a minute. */
export function optionGroupsQuery() {
  return queryOptions({
    queryKey: keys.optionGroups,
    queryFn: fetchOptionGroups,
    staleTime: 30_000,
  })
}
