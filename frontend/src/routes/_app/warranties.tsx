import { createFileRoute, useSearch } from "@tanstack/react-router"

import { WarrantyWorkspace } from "@/features/warranty/warranty-workspace"
import { prefetchWarranties } from "@/lib/prefetch"

const warrantyTabValues = new Set(["claims", "devices", "policies"])

export type WarrantyUrlTab = "claims" | "devices" | "policies"

/** `?tab=` deep link target; unknown values fall back to Claims. */
export function validateWarrantySearch(search: Record<string, unknown>): {
  tab?: WarrantyUrlTab
} {
  return {
    tab: warrantyTabValues.has(String(search.tab))
      ? (search.tab as WarrantyUrlTab)
      : undefined,
  }
}

export const Route = createFileRoute("/_app/warranties")({
  loader: ({ context }) => prefetchWarranties(context.queryClient),
  validateSearch: validateWarrantySearch,
  component: WarrantyRoute,
})

function WarrantyRoute() {
  const search = useSearch({ from: "/_app/warranties" })
  return (
    <WarrantyWorkspace key={search.tab ?? "claims"} initialTab={search.tab} />
  )
}
