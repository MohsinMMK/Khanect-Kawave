import { createFileRoute, useSearch } from "@tanstack/react-router"

import { SalesWorkspace } from "@/features/sales/sales-workspace"
import { prefetchDocumentRegisters } from "@/lib/prefetch"

export const Route = createFileRoute("/_app/sales")({
  loader: ({ context }) => prefetchDocumentRegisters(context.queryClient),
  validateSearch: (search: Record<string, unknown>) => ({
    original: typeof search.original === "string" ? search.original : undefined,
  }),
  component: SalesRoute,
})

function SalesRoute() {
  const search = useSearch({ from: "/_app/sales" })
  return <SalesWorkspace initialOriginalId={search.original} />
}
