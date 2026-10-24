import { createFileRoute } from "@tanstack/react-router"

import { ConsoleProfile } from "@/features/console/console-profile"
import { useConsoleOperator } from "@/features/console/console-session"

/** `/console/profile`: the operator's own photo, name, email and preferences. */
export const Route = createFileRoute("/console/profile")({
  component: ConsoleProfileRoute,
})

function ConsoleProfileRoute() {
  const operator = useConsoleOperator()
  return operator ? <ConsoleProfile operator={operator} /> : null
}
