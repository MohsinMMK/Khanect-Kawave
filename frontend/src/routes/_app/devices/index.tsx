import { createFileRoute } from "@tanstack/react-router"

import { DevicesListPage } from "@/features/devices/devices-workspace"

export const Route = createFileRoute("/_app/devices/")({
  component: DevicesListPage,
})
