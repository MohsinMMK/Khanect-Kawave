import { createFileRoute, useNavigate } from "@tanstack/react-router"

import { DevicesListPage } from "@/features/devices/devices-workspace"
import {
  validateDevicesSearch,
  type DevicesSearch,
} from "@/features/devices/device-register-search"
import { useBatchedSearchPatch, withSavedView } from "@/lib/route-search"

/**
 * `/devices`: the device register. Defaults stay out of the URL; `q` (with
 * `by=serial` for a serial number) finds one device, `item` keeps one
 * catalog item's devices and `device` opens that device in the side peek.
 */
export const Route = createFileRoute("/_app/devices/")({
  validateSearch: withSavedView(validateDevicesSearch),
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
