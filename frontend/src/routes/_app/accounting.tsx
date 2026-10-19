import { createFileRoute, useNavigate } from "@tanstack/react-router"

import {
  ACCOUNTING_VIEW_VALUES,
  type AccountingSearch,
} from "@/features/accounting/accounting-views"
import { AccountingWorkspace } from "@/features/accounting/accounting-workspace"
import { prefetchAccounting } from "@/lib/prefetch"
import {
  optionalSearchChoice,
  optionalSearchText,
  useBatchedSearchPatch,
} from "@/lib/route-search"

/**
 * `/accounting`: reports, the chart of accounts, periods, the manual journal
 * and opening balances as view tabs. Defaults stay out of the URL.
 */
export const Route = createFileRoute("/_app/accounting")({
  validateSearch: (search: Record<string, unknown>): AccountingSearch => ({
    view: optionalSearchChoice(search.view, ACCOUNTING_VIEW_VALUES),
    q: optionalSearchText(search.q),
    account: optionalSearchText(search.account),
    period: optionalSearchText(search.period),
    task:
      search.task === "new-period" || search.task === "new-account"
        ? search.task
        : undefined,
  }),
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
