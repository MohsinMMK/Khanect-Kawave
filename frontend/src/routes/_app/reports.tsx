import { createFileRoute, useNavigate } from "@tanstack/react-router"

import { OperationalReportsWorkspace } from "@/features/reports/operational-reports-workspace"
import {
  validateReportSearch,
  type ReportSearch,
} from "@/features/reports/report-search"
import { useBatchedSearchPatch, withSavedView } from "@/lib/route-search"

/**
 * `/reports`: the report, period, exact dates and search live in the URL, so
 * a reload or link keeps the scope (the Location and Money owed side belong
 * to the report's saved views). Changes replace the entry, as on Money and
 * Accounting, so Back leaves the page.
 */
export const Route = createFileRoute("/_app/reports")({
  validateSearch: withSavedView(validateReportSearch),
  component: ReportsRoute,
})

function ReportsRoute() {
  const search = Route.useSearch()
  const navigate = useNavigate({ from: Route.fullPath })
  const writeSearch = useBatchedSearchPatch<ReportSearch>(
    (patch) =>
      void navigate({
        search: (previous) => ({ ...previous, ...patch }),
        replace: true,
      })
  )
  return (
    <OperationalReportsWorkspace search={search} onSearchChange={writeSearch} />
  )
}
