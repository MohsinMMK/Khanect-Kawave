import { createFileRoute, useNavigate } from "@tanstack/react-router"

import { DevicesListPage } from "@/features/devices/devices-workspace"
import {
  validateDevicesSearch,
  type DevicesSearch,
} from "@/features/devices/device-register-search"
import { useBatchedSearchPatch } from "@/lib/route-search"

/**
 * `/devices`: the device register. Defaults stay out of the URL; `status`
 * picks a view, `q` (with `by=serial` for a serial number) finds one device,
 * `item` keeps one catalog item's devices and `device` opens that device's
 * side sheet.
 */
export const Route = createFileRoute("/_app/devices/")({
  validateSearch: validateDevicesSearch,
  component: DevicesRoute,
})

function DevicesRoute() {
  const search = Route.useSearch()
  const navigate = useNavigate({ from: Route.fullPath })
  const writeSearch = useBatchedSearchPatch<DevicesSearch>(
    (patch) =>
      void navigate({
        search: (previous) => ({ ...previous, ...patch }),
        replace: true,
      })
  )
  return <DevicesListPage search={search} onSearchChange={writeSearch} />
}
