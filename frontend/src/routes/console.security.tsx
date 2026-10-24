import { createFileRoute } from "@tanstack/react-router"

import { ConsoleSecurityPage } from "@/features/console/console-security"
import { useConsoleOperator } from "@/features/console/console-session"

/** `/console/security`: password, authenticator app, devices and sign-ins. */
export const Route = createFileRoute("/console/security")({
  component: ConsoleSecurityRoute,
})

function ConsoleSecurityRoute() {
  const operator = useConsoleOperator()
  return operator ? <ConsoleSecurityPage operator={operator} /> : null
}
