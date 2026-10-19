import { createFileRoute, useNavigate } from "@tanstack/react-router"

import {
  validateWarrantySearch,
  type WarrantySearch,
} from "@/features/warranty/warranty-register-search"
import { WarrantyWorkspace } from "@/features/warranty/warranty-workspace"
import { prefetchWarranties } from "@/lib/prefetch"
import { useBatchedSearchPatch } from "@/lib/route-search"

/**
 * `/warranties`: claim notes, device warranties and warranty terms. The
 * view (`tab`), search (`q`) and status filter live in the URL; defaults
 * stay out. `claim` opens that claim note and `warranty` that device
 * warranty in the record sheet, or on its full page (its own history entry)
 * when the viewer chose Full page.
 */
export const Route = createFileRoute("/_app/warranties")({
  loader: ({ context }) => prefetchWarranties(context.queryClient),
  validateSearch: validateWarrantySearch,
  component: WarrantyRoute,
})

function WarrantyRoute() {
  const search = Route.useSearch()
  const navigate = useNavigate({ from: Route.fullPath })
  const writeSearch = useBatchedSearchPatch<WarrantySearch>(
    (patch) =>
      void navigate({
        search: (previous) => ({ ...previous, ...patch }),
        replace: true,
      })
  )
  return (
    <WarrantyWorkspace
      search={search}
      onSearchChange={writeSearch}
      onSearchPush={(patch) =>
        void navigate({ search: (previous) => ({ ...previous, ...patch }) })
      }
    />
  )
}
