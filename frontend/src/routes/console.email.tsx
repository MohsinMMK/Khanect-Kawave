import { createFileRoute } from "@tanstack/react-router"

import { ConsoleEmail } from "@/features/console/console-email"
import { useConsoleOperator } from "@/features/console/console-session"

/** `/console/email`: mail mode, the day's sends and the emails that could not be sent. */
export const Route = createFileRoute("/console/email")({
  component: ConsoleEmailRoute,
})

function ConsoleEmailRoute() {
  const operator = useConsoleOperator()
  return operator ? <ConsoleEmail operator={operator} /> : null
}
