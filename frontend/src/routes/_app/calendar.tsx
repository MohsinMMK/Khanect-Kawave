import { createFileRoute, useNavigate } from "@tanstack/react-router"

import {
  validateCalendarSearch,
  type CalendarSearch,
} from "@/features/calendar/calendar-search"
import { CalendarWorkspace } from "@/features/calendar/calendar-workspace"
import { loadMessages } from "@/lib/i18n/i18n"
import { useBatchedSearchPatch } from "@/lib/route-search"

/**
 * `/calendar`: the shop's shared calendar, full screen with no section panel.
 * The day and view live in the URL, so coming back from a record lands where
 * you were; `day` with `activity` opens that day's list.
 */
export const Route = createFileRoute("/_app/calendar")({
  validateSearch: validateCalendarSearch,
  // Calendar text loads with the page, in the saved language only.
  loader: () => loadMessages("calendar"),
  component: CalendarRoute,
})

function CalendarRoute() {
  const search = Route.useSearch()
  const navigate = useNavigate({ from: Route.fullPath })
  const writeSearch = useBatchedSearchPatch<CalendarSearch>(
    (patch) =>
      void navigate({
        search: (previous) => ({ ...previous, ...patch }),
        replace: true,
      })
  )
  return <CalendarWorkspace search={search} onSearchChange={writeSearch} />
}
