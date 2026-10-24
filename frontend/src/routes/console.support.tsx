import { createFileRoute } from "@tanstack/react-router"

import { useConsoleOperator } from "@/features/console/console-session"
import { ConsoleSupport } from "@/features/console/console-support"

/** `/console/support`: what people wrote from their shop's Contact support page. */
export const Route = createFileRoute("/console/support")({
  component: ConsoleSupportRoute,
})

function ConsoleSupportRoute() {
  const operator = useConsoleOperator()
  return operator ? <ConsoleSupport operator={operator} /> : null
}
