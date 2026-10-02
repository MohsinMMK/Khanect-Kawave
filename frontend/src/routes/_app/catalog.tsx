import { createFileRoute } from "@tanstack/react-router"

import { CatalogWorkspace } from "@/features/catalog/catalog-workspace"
import { prefetchCatalog } from "@/lib/prefetch"

export const Route = createFileRoute("/_app/catalog")({
  loader: ({ context }) => prefetchCatalog(context.queryClient),
  validateSearch: (search: Record<string, unknown>): { create?: boolean } => ({
    create:
      search.create === true || search.create === "true" ? true : undefined,
  }),
  component: CatalogRoute,
})

function CatalogRoute() {
  const { create } = Route.useSearch()
  return <CatalogWorkspace createRequested={create} />
}
