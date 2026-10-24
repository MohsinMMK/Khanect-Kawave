import { createFileRoute } from "@tanstack/react-router"

import { ConsoleSystem } from "@/features/console/console-system"
import { useConsoleOperator } from "@/features/console/console-session"

/** `/console/system`: the running release, data versions, jobs, services, backup and credentials. */
export const Route = createFileRoute("/console/system")({
  component: ConsoleSystemRoute,
})

function ConsoleSystemRoute() {
  const operator = useConsoleOperator()
  return operator ? <ConsoleSystem operator={operator} /> : null
}
