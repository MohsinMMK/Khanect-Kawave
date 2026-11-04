import { createFileRoute, useNavigate } from "@tanstack/react-router"

import { ConsoleHome } from "@/features/console/console-home"
import {
  validateConsoleSearch,
  type ConsoleSearch,
} from "@/features/console/console-route-search"
import { useBatchedSearchPatch } from "@/lib/route-search"

/**
 * `/console`: the shops register. Defaults stay out of the URL; `shop`
 * opens that shop's record sheet over the list, or its full page in place
 * of the list.
 */
export const Route = createFileRoute("/console/")({
  validateSearch: validateConsoleSearch,
  component: ConsoleHomeRoute,
})

function ConsoleHomeRoute() {
  const search = Route.useSearch()
  const navigate = useNavigate({ from: Route.fullPath })
  const writeSearch = useBatchedSearchPatch<ConsoleSearch>(
    (patch) =>
      void navigate({
        search: (previous) => ({ ...previous, ...patch }),
        replace: true,
      })
  )
  return (
    <ConsoleHome
      search={search}
      onSearchChange={writeSearch}
      onSearchPush={(patch) =>
        void navigate({ search: (previous) => ({ ...previous, ...patch }) })
      }
    />
  )
}
