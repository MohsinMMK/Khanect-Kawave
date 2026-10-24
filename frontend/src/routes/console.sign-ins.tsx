import { createFileRoute } from "@tanstack/react-router"

import { useConsoleOperator } from "@/features/console/console-session"
import { ConsoleSignIns } from "@/features/console/console-sign-ins"

/** `/console/sign-ins`: locked-out people and shops signed in now. */
export const Route = createFileRoute("/console/sign-ins")({
  component: ConsoleSignInsRoute,
})

function ConsoleSignInsRoute() {
  const operator = useConsoleOperator()
  return operator ? <ConsoleSignIns operator={operator} /> : null
}
