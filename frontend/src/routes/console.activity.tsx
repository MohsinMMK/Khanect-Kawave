import { createFileRoute, useNavigate } from "@tanstack/react-router"

import { ConsoleActivity } from "@/features/console/console-activity"
import { validateActivitySearch } from "@/features/console/console-activity-format"
import type { ConsoleActivityFilter } from "@/features/console/console-api"
import { useConsoleOperator } from "@/features/console/console-session"
import { useBatchedSearchPatch } from "@/lib/route-search"

/** `/console/activity`: the Console's audit, filtered by the URL. */
export const Route = createFileRoute("/console/activity")({
  validateSearch: validateActivitySearch,
  component: ConsoleActivityRoute,
})

function ConsoleActivityRoute() {
  const operator = useConsoleOperator()
  const filter = Route.useSearch()
  const navigate = useNavigate({ from: Route.fullPath })
  const writeFilter = useBatchedSearchPatch<ConsoleActivityFilter>(
    (patch) =>
      void navigate({
        search: (previous) => ({ ...previous, ...patch }),
        replace: true,
      })
  )
  return operator ? (
    <ConsoleActivity
      operator={operator}
      filter={filter}
      onFilterChange={writeFilter}
    />
  ) : null
}
