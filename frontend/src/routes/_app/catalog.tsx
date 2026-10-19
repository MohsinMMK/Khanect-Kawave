import { createFileRoute, useNavigate } from "@tanstack/react-router"

import {
  validateCatalogSearch,
  type CatalogSearch,
} from "@/features/catalog/catalog-search"
import { CatalogWorkspace } from "@/features/catalog/catalog-workspace"
import { prefetchCatalog } from "@/lib/prefetch"
import { useBatchedSearchPatch } from "@/lib/route-search"

/**
 * `/catalog`: the view tab, search, filters and the open brand, product,
 * item or service sheet live in the URL, so a reload or a shared link keeps them.
 */
export const Route = createFileRoute("/_app/catalog")({
  loader: ({ context }) => prefetchCatalog(context.queryClient),
  validateSearch: validateCatalogSearch,
  component: CatalogRoute,
})

function CatalogRoute() {
  const {
    create,
    brand,
    product,
    item,
    service,
    view,
    q,
    brands,
    category,
    status,
  } = Route.useSearch()
  const navigate = useNavigate({ from: Route.fullPath })
  const writeSearch = useBatchedSearchPatch<CatalogSearch>(
    (patch) =>
      void navigate({
        search: (current) => ({ ...current, ...patch }),
        replace: true,
      })
  )
  return (
    <CatalogWorkspace
      createRequested={create}
      records={{ brand, product, item, service }}
      onRecordsChange={(patch, options) => {
        // A record opening on its full page gets its own history entry.
        if (options?.push)
          void navigate({ search: (current) => ({ ...current, ...patch }) })
        else writeSearch(patch)
      }}
      filters={{ view, q, brands, category, status }}
      onFiltersChange={writeSearch}
    />
  )
}
