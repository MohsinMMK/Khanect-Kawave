import { createFileRoute } from "@tanstack/react-router"

import { CustomersPage } from "@/features/parties/parties-workspace"
import { prefetchParties } from "@/lib/prefetch"

export const Route = createFileRoute("/_app/customers")({
  loader: ({ context }) => prefetchParties(context.queryClient),
  component: CustomersPage,
})
