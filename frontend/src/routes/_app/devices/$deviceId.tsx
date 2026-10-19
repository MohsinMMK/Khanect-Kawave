import { createFileRoute } from "@tanstack/react-router"

import { DevicePage } from "@/features/devices/device-page"
import { prefetchDevice } from "@/lib/prefetch"

/**
 * `/devices/<id>`: the device's full page, opened from the record sheet's
 * Full page layout or a pinned device. A failed prefetch leaves the page to
 * show its own retry.
 */
export const Route = createFileRoute("/_app/devices/$deviceId")({
  loader: ({ context, params }) =>
    prefetchDevice(context.queryClient, params.deviceId).catch(() => undefined),
  component: DeviceRoute,
})

function DeviceRoute() {
  const { deviceId } = Route.useParams()
  return <DevicePage key={deviceId} deviceId={deviceId} />
}
