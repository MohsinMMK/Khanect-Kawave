import { useQuery } from "@tanstack/react-query"

import { fetchDeviceWarranty } from "@/lib/api"
import { ApiRequestError } from "@/lib/http"
import { keys } from "@/lib/query-keys"

/**
 * Loads a device warranty that is not among the loaded register rows (a
 * link or a reload) by its id, however old, with its device's IMEI and
 * serial numbers. An id the shop does not have answers 404.
 */
export function useWarrantySnapshotLookup(
  id: string | undefined,
  enabled: boolean
) {
  return useQuery({
    queryKey: keys.deviceWarranty(id ?? ""),
    queryFn: ({ signal }) => fetchDeviceWarranty(id ?? "", signal),
    enabled: enabled && Boolean(id),
    retry: false,
  })
}

/** The lookup's answer when the warranty does not exist in this shop. */
export function isWarrantyNotFound(error: unknown): boolean {
  return error instanceof ApiRequestError && error.status === 404
}
