import { createFileRoute } from "@tanstack/react-router"

import { TransfersWorkspace } from "@/features/inventory/transfers-workspace"

export const Route = createFileRoute("/_app/transfers")({
  validateSearch: (search: Record<string, unknown>): { create?: boolean } => ({
    create:
      search.create === true || search.create === "true" ? true : undefined,
  }),
  component: TransfersRoute,
})

function TransfersRoute() {
  const { create } = Route.useSearch()
  return <TransfersWorkspace createRequested={create} />
}
