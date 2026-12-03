import { createFileRoute, useNavigate } from "@tanstack/react-router"

import { SellPage } from "@/features/sell/sell-page"
import { prefetchSell } from "@/lib/prefetch"

const optionalString = (value: unknown) =>
  typeof value === "string" && value ? value : undefined

type SellSearch = {
  replacementFor?: string
  customer?: string
}

export const Route = createFileRoute("/_app/sell")({
  validateSearch: (search: Record<string, unknown>): SellSearch => ({
    /** A posted sale this new sale replaces, from its document page. */
    replacementFor: optionalString(search.replacementFor),
    /** A customer chosen before the cart, from Sell to on their page. */
    customer: optionalString(search.customer),
  }),
  loader: ({ context }) => prefetchSell(context.queryClient),
  component: SellRoute,
})

function SellRoute() {
  const { replacementFor, customer } = Route.useSearch()
  const navigate = useNavigate({ from: Route.fullPath })
  return (
    <SellPage
      replacementFor={replacementFor}
      customer={customer}
      onArrived={() =>
        void navigate({
          search: (current) => ({
            ...current,
            replacementFor: undefined,
            customer: undefined,
          }),
          replace: true,
        })
      }
    />
  )
}
