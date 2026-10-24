import { createFileRoute } from "@tanstack/react-router"

import { ConsoleSignup } from "@/features/console/console-signup"
import { useConsoleOperator } from "@/features/console/console-session"

/** `/console/signup`: sign-up and Google sign-up, approval, countries, blocked domains and maintenance. */
export const Route = createFileRoute("/console/signup")({
  component: ConsoleSignupRoute,
})

function ConsoleSignupRoute() {
  const operator = useConsoleOperator()
  return operator ? <ConsoleSignup operator={operator} /> : null
}
