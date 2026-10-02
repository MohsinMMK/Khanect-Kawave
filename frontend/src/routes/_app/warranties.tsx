import { createFileRoute } from "@tanstack/react-router"

import { WarrantyWorkspace } from "@/features/warranty/warranty-workspace"
import { prefetchWarranties } from "@/lib/prefetch"

export const Route = createFileRoute("/_app/warranties")({
  loader: ({ context }) => prefetchWarranties(context.queryClient),
  component: WarrantyWorkspace,
})
