import { createFileRoute } from "@tanstack/react-router"

import { PurchasesWorkspace } from "@/features/purchases/purchases-workspace"
import { prefetchDocumentRegisters } from "@/lib/prefetch"

export const Route = createFileRoute("/_app/purchases")({
  loader: ({ context }) => prefetchDocumentRegisters(context.queryClient),
  validateSearch: (search: Record<string, unknown>): { create?: boolean } => ({
    create:
      search.create === true || search.create === "true" ? true : undefined,
  }),
  component: PurchasesRoute,
})

function PurchasesRoute() {
  const { create } = Route.useSearch()
  return <PurchasesWorkspace createRequested={create} />
}
