import { createFileRoute, useNavigate } from "@tanstack/react-router"

import { TABLE_VIEWS, type TableView } from "@/features/tables/tables-model"
import { TablesScreen } from "@/features/tables/tables-screen"

/** `/tables`: the open orders, as the floor (no `view`), a board or a list. */
export const Route = createFileRoute("/_app/tables")({
  validateSearch: (search: Record<string, unknown>): { view?: TableView } => ({
    view: TABLE_VIEWS.find(
      (value) => value === search.view && value !== "floor"
    ),
  }),
  component: TablesRoute,
})

function TablesRoute() {
  const { view } = Route.useSearch()
  const navigate = useNavigate({ from: Route.fullPath })
  return (
    <TablesScreen
      view={view ?? "floor"}
      onViewChange={(next) =>
        void navigate({
          search: { view: next === "floor" ? undefined : next },
          replace: true,
        })
      }
    />
  )
}
