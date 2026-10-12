import { createFileRoute } from "@tanstack/react-router"

import { PartyDetailPage } from "@/features/parties/parties-workspace"
import { prefetchParty } from "@/lib/prefetch"

export const Route = createFileRoute("/_app/parties/$partyId")({
  validateSearch: (
    search: Record<string, unknown>
  ): { from?: "customer" | "supplier" } =>
    search.from === "customer" || search.from === "supplier"
      ? { from: search.from }
      : {},
  loader: ({ context, params }) =>
    prefetchParty(context.queryClient, params.partyId),
  component: PartyDetailPage,
})
