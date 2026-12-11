import { createFileRoute } from "@tanstack/react-router"

import { HousekeepingScreen } from "@/features/hotel/housekeeping-screen"

/** `/housekeeping`: which rooms to clean. */
export const Route = createFileRoute("/_app/housekeeping")({
  component: HousekeepingScreen,
})
