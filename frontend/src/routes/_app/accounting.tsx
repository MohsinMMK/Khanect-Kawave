import { createFileRoute, useNavigate } from "@tanstack/react-router"

import { validateAccountingSearch } from "@/features/accounting/accounting-search"
import type { AccountingSearch } from "@/features/accounting/accounting-views"
import { AccountingWorkspace } from "@/features/accounting/accounting-workspace"
import { prefetchAccounting } from "@/lib/prefetch"
import { useBatchedSearchPatch, withSavedView } from "@/lib/route-search"

/**
 * `/accounting`: reports, the chart of accounts, periods, the manual journal
 * and opening balances as view tabs. Defaults stay out of the URL. On
 * Reports the chosen report and its applied dates, account and name search
 * are in the URL too (`validateAccountingSearch`), so a report link can be
 * shared, Back returns to the last statement and a reload keeps it.
 */
export const Route = createFileRoute("/_app/accounting")({
  validateSearch: withSavedView(validateAccountingSearch),
  loader: ({ context }) => prefetchAccounting(context.queryClient),
  component: AccountingRoute,
})

function AccountingRoute() {
  const search = Route.useSearch()
  const navigate = useNavigate({ from: Route.fullPath })
  const writeSearch = useBatchedSearchPatch<AccountingSearch>(
    (patch) =>
      void navigate({
        search: (previous) => ({ ...previous, ...patch }),
        replace: true,
      })
  )
  return (
    <AccountingWorkspace
      search={search}
      onSearchChange={writeSearch}
      onSearchPush={(patch) =>
        void navigate({ search: (previous) => ({ ...previous, ...patch }) })
      }
    />
  )
}
