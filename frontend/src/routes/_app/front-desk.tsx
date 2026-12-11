import { createFileRoute, useNavigate } from "@tanstack/react-router"

import {
  FrontDeskScreen,
  type FrontDeskView,
} from "@/features/hotel/front-desk-screen"

/** `/front-desk`: a hotel's day (no `view`), or its rooms by night. */
export const Route = createFileRoute("/_app/front-desk")({
  validateSearch: (
    search: Record<string, unknown>
  ): { view?: FrontDeskView } => ({
    view: search.view === "calendar" ? "calendar" : undefined,
  }),
  component: FrontDeskRoute,
})

function FrontDeskRoute() {
  const { view } = Route.useSearch()
  const navigate = useNavigate({ from: Route.fullPath })
  return (
    <FrontDeskScreen
      view={view ?? "today"}
      onViewChange={(next) =>
        void navigate({
          search: { view: next === "today" ? undefined : next },
          replace: true,
        })
      }
    />
  )
}
