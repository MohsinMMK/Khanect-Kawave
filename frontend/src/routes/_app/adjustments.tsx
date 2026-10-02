import { createFileRoute } from "@tanstack/react-router"

import { AdjustmentsWorkspace } from "@/features/inventory/adjustments-workspace"

export const Route = createFileRoute("/_app/adjustments")({
  validateSearch: (search: Record<string, unknown>): { create?: boolean } => ({
    create:
      search.create === true || search.create === "true" ? true : undefined,
  }),
  component: AdjustmentsRoute,
})

function AdjustmentsRoute() {
  const { create } = Route.useSearch()
  return <AdjustmentsWorkspace createRequested={create} />
}
