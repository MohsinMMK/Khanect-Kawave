import { createFileRoute, useNavigate } from "@tanstack/react-router"

import {
  validateTradeInsSearch,
  type TradeInsSearch,
} from "@/features/trade-in/trade-in-search"
import { TradeInsPage } from "@/features/trade-in/trade-ins-page"
import { useBatchedSearchPatch, withSavedView } from "@/lib/route-search"

/**
 * `/trade-ins`: the Trade-ins register. `new=true` opens the add form in
 * the trade-in sheet over the register; `create=true` (sidebar, command
 * palette) turns into `new=true`. Defaults stay out of the URL; `trade`
 * opens that trade-in's sheet, or its full page (its own history entry)
 * when the viewer chose Full page.
 */
export const Route = createFileRoute("/_app/trade-ins")({
  validateSearch: withSavedView(validateTradeInsSearch),
  component: TradeInRoute,
})

function TradeInRoute() {
  const search = Route.useSearch()
  const navigate = useNavigate({ from: Route.fullPath })
  const writeSearch = useBatchedSearchPatch<TradeInsSearch>(
    (patch) =>
      void navigate({
        search: (previous) => ({ ...previous, ...patch }),
        replace: true,
      })
  )
  return (
    <TradeInsPage
      search={search}
      onSearchChange={writeSearch}
      onSearchPush={(patch) =>
        void navigate({ search: (previous) => ({ ...previous, ...patch }) })
      }
      onCreate={() =>
        void navigate({
          search: (previous) => ({
            ...previous,
            create: undefined,
            new: true,
            trade: undefined,
          }),
        })
      }
    />
  )
}
