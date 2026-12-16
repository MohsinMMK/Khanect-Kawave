import { createFileRoute } from "@tanstack/react-router"

import { ConsoleAi } from "@/features/console/console-ai"
import { useConsoleOperator } from "@/features/console/console-session"

/** `/console/ai`: who pays for AI, what is sold and the shared settings. */
export const Route = createFileRoute("/console/ai")({
  component: ConsoleAiRoute,
})

function ConsoleAiRoute() {
  const operator = useConsoleOperator()
  return operator ? <ConsoleAi operator={operator} /> : null
}
