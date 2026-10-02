import { createFileRoute } from "@tanstack/react-router"

import { PartiesListPage } from "@/features/parties/parties-workspace"
import { prefetchParties } from "@/lib/prefetch"

export const Route = createFileRoute("/_app/parties/")({
  loader: ({ context }) => prefetchParties(context.queryClient),
  component: PartiesListPage,
})
