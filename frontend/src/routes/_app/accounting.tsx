import { createFileRoute } from "@tanstack/react-router"

import { AccountingWorkspace } from "@/features/accounting/accounting-workspace"
import { prefetchAccounting } from "@/lib/prefetch"

function AccountingRoute() {
  const { task } = Route.useSearch()
  return (
    <AccountingWorkspace
      key={task ?? "actions"}
      newPeriodOpen={task === "new-period"}
    />
  )
}

export const Route = createFileRoute("/_app/accounting")({
  validateSearch: (search: Record<string, unknown>) => ({
    task: search.task === "new-period" ? ("new-period" as const) : undefined,
  }),
  loader: ({ context }) => prefetchAccounting(context.queryClient),
  component: AccountingRoute,
})
