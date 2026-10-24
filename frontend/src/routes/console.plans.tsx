import { createFileRoute } from "@tanstack/react-router"

import { ConsolePlans } from "@/features/console/console-plans"
import { useConsoleOperator } from "@/features/console/console-session"

/** `/console/plans`: what each plan allows a shop. */
export const Route = createFileRoute("/console/plans")({
  component: ConsolePlansRoute,
})

function ConsolePlansRoute() {
  const operator = useConsoleOperator()
  return operator ? <ConsolePlans operator={operator} /> : null
}
