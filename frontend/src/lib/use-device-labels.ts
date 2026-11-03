import { useCallback, useMemo } from "react"
import { keepPreviousData, useQuery } from "@tanstack/react-query"

import { fetchDevicesByIds } from "@/lib/api"
import { keys } from "@/lib/query-keys"
import type { DeviceView } from "@/lib/types"

/** A device's IMEI and serial values, or "Device" when it has none. */
export function deviceIdentifierText(
  device: Pick<DeviceView, "identifiers"> | undefined
): string {
  return (
    device?.identifiers.map((identifier) => identifier.value).join(" · ") ||
    "Device"
  )
}

/**
 * Names the devices a screen shows by their IMEI or serial number. Only the
 * ids on screen are looked up, so a row is named however many devices the
 * shop has; an id still loading or not found reads "Device". The previous
 * names stay while a new page's devices load.
 */
export function useDeviceLabels(
  deviceIds: readonly (string | null | undefined)[],
  enabled = true
) {
  const idKey = [
    ...new Set(deviceIds.filter((id): id is string => Boolean(id))),
  ]
    .sort()
    .join(",")
  const ids = useMemo(() => (idKey ? idKey.split(",") : []), [idKey])
  const query = useQuery({
    queryKey: keys.devices(`ids:${idKey}`),
    queryFn: ({ signal }) => fetchDevicesByIds(ids, signal),
    enabled: enabled && ids.length > 0,
    placeholderData: keepPreviousData,
  })
  const byId = useMemo(
    () => new Map((query.data ?? []).map((device) => [device.id, device])),
    [query.data]
  )
  const deviceLabel = useCallback(
    (deviceId: string) => deviceIdentifierText(byId.get(deviceId)),
    [byId]
  )
  return { deviceLabel, query }
}
