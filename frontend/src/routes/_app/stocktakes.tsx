import { createFileRoute } from "@tanstack/react-router"

import { StocktakesWorkspace } from "@/features/inventory/stocktakes-workspace"

export const Route = createFileRoute("/_app/stocktakes")({
  validateSearch: (search: Record<string, unknown>): { create?: boolean } => ({
    create:
      search.create === true || search.create === "true" ? true : undefined,
  }),
  component: StocktakesRoute,
})

function StocktakesRoute() {
  const { create } = Route.useSearch()
  return <StocktakesWorkspace createRequested={create} />
}
