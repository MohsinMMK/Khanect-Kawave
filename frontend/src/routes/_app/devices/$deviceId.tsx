import { createFileRoute } from "@tanstack/react-router"

import { DeviceDetailPage } from "@/features/devices/devices-workspace"
import { prefetchDevice } from "@/lib/prefetch"

export const Route = createFileRoute("/_app/devices/$deviceId")({
  loader: ({ context, params }) =>
    prefetchDevice(context.queryClient, params.deviceId),
  component: DeviceDetailPage,
})
