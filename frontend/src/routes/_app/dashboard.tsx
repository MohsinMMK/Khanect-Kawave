import { createFileRoute, useNavigate } from "@tanstack/react-router"

import { DashboardPage } from "@/features/home/dashboard-page"
import {
  DASHBOARD_PERIODS,
  type DashboardPeriod,
} from "@/features/home/dashboard-period"

type DashboardSearch = { period?: DashboardPeriod }

/**
 * `/dashboard`: the period lives in the URL (Last 7 days when absent), so a
 * reload or link keeps it. Changes replace the entry, so Back leaves the page.
 */
export const Route = createFileRoute("/_app/dashboard")({
  validateSearch: (search: Record<string, unknown>): DashboardSearch => ({
    period: DASHBOARD_PERIODS.find((value) => value === search.period),
  }),
  component: DashboardRoute,
})

function DashboardRoute() {
  const { period } = Route.useSearch()
  const navigate = useNavigate({ from: Route.fullPath })
  return (
    <DashboardPage
      period={period ?? "last-7"}
      onPeriodChange={(next) =>
        void navigate({
          search: { period: next === "last-7" ? undefined : next },
          replace: true,
        })
      }
    />
  )
}
