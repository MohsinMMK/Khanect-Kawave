import { createFileRoute } from "@tanstack/react-router"

import { ConsoleTeam } from "@/features/console/console-team"
import { useConsoleOperator } from "@/features/console/console-session"

/** `/console/team`: the Console accounts, their roles and turning them off or on. */
export const Route = createFileRoute("/console/team")({
  component: ConsoleTeamRoute,
})

function ConsoleTeamRoute() {
  const operator = useConsoleOperator()
  return operator ? <ConsoleTeam operator={operator} /> : null
}
