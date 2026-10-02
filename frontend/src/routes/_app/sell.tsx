import { createFileRoute } from "@tanstack/react-router"

import { useEffect } from "react"
import { HomePage } from "@/features/home/home-page"
import { useNewSale } from "@/features/sell/use-new-sale"
import { prefetchSell } from "@/lib/prefetch"

export const Route = createFileRoute("/_app/sell")({
  validateSearch: (search: Record<string, unknown>) => ({
    replacementFor:
      typeof search.replacementFor === "string"
        ? search.replacementFor
        : undefined,
  }),
  loader: ({ context }) => prefetchSell(context.queryClient),
  component: SellRoute,
})

function SellRoute() {
  const { replacementFor } = Route.useSearch()
  const { openSale } = useNewSale()
  useEffect(() => {
    openSale(replacementFor)
  }, [openSale, replacementFor])
  return <HomePage />
}
