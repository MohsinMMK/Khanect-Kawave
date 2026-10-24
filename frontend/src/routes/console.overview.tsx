import { createFileRoute } from "@tanstack/react-router"

import { ConsoleOverview } from "@/features/console/console-overview"
import { useConsoleOperator } from "@/features/console/console-session"

/** `/console/overview`: what needs someone, the counts and the trend. */
export const Route = createFileRoute("/console/overview")({
  component: ConsoleOverviewRoute,
})

function ConsoleOverviewRoute() {
  const operator = useConsoleOperator()
  return operator ? <ConsoleOverview operator={operator} /> : null
}
