import { createFileRoute } from "@tanstack/react-router"

import { ConsoleAnnouncements } from "@/features/console/console-announcements"
import { useConsoleOperator } from "@/features/console/console-session"

/** `/console/announcements`: notices shown to shop staff, and ending one early. */
export const Route = createFileRoute("/console/announcements")({
  component: ConsoleAnnouncementsRoute,
})

function ConsoleAnnouncementsRoute() {
  const operator = useConsoleOperator()
  return operator ? <ConsoleAnnouncements operator={operator} /> : null
}
