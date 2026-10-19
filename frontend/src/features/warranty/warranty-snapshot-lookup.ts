import { useQuery } from "@tanstack/react-query"

import { fetchDevice, fetchDeviceWarranties } from "@/lib/api"
import { businessQueryKey } from "@/lib/session-runtime"
import type { WarrantySnapshotPageRecord } from "@/lib/types"

/**
 * Finds a device warranty that is not among the loaded register rows (a
 * link or a reload): the shop's newest saved warranties name its device,
 * whose IMEI and serial numbers then load. Older warranties than that list
 * holds report that they could not be found.
 */
export function useWarrantySnapshotLookup(
  id: string | undefined,
  enabled: boolean
) {
  return useQuery({
    queryKey: businessQueryKey(["device-warranties", "one", id ?? ""]),
    queryFn: async (): Promise<WarrantySnapshotPageRecord> => {
      const saved = await fetchDeviceWarranties()
      const found = saved.find((warranty) => warranty.id === id)
      if (!found)
        throw new Error(
          "This device warranty could not be found. Search for its device in Device warranties."
        )
      const device = await fetchDevice(found.device_id)
      return {
        snapshot:
          device.warranties.find((warranty) => warranty.id === id) ?? found,
        device: { id: device.id, identifiers: device.identifiers },
      }
    },
    enabled: enabled && Boolean(id),
    retry: false,
  })
}
