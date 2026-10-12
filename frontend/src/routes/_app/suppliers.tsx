import { createFileRoute } from "@tanstack/react-router"

import { SuppliersPage } from "@/features/parties/parties-workspace"
import { prefetchParties } from "@/lib/prefetch"

export const Route = createFileRoute("/_app/suppliers")({
  loader: ({ context }) => prefetchParties(context.queryClient),
  component: SuppliersPage,
})
