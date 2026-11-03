import { createFileRoute } from "@tanstack/react-router"

import { CalendarWorkspace } from "@/features/calendar/calendar-workspace"

/** `/calendar`: the shop's shared calendar, full screen with no section panel. */
export const Route = createFileRoute("/_app/calendar")({
  component: CalendarWorkspace,
})
