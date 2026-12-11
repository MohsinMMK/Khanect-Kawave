import { createFileRoute, useNavigate } from "@tanstack/react-router"

import { DashboardPage } from "@/features/home/dashboard-page"
import { loadMessages } from "@/lib/i18n/i18n"

type DashboardSearch = { dashboard?: string }

/**
 * `/dashboard`: the open dashboard tab lives in the URL (the first one when
 * absent), so a reload or link keeps it. Changes replace the entry, so Back
 * leaves the page.
 */
export const Route = createFileRoute("/_app/dashboard")({
  validateSearch: (search: Record<string, unknown>): DashboardSearch => ({
    dashboard:
      typeof search.dashboard === "string" && search.dashboard.length <= 120
        ? search.dashboard
        : undefined,
  }),
  loader: () => loadMessages("dashboard"),
  component: DashboardRoute,
})

function DashboardRoute() {
  const { dashboard } = Route.useSearch()
  const navigate = useNavigate({ from: Route.fullPath })
  return (
    <DashboardPage
      dashboardId={dashboard}
      onDashboardChange={(next) =>
        void navigate({ search: { dashboard: next }, replace: true })
      }
    />
  )
}
