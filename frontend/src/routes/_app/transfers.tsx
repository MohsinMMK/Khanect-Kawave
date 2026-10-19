import { createFileRoute, useNavigate } from "@tanstack/react-router"

import {
  TRANSFER_SORT_KEYS,
  TRANSFER_VIEW_VALUES,
  type TransferSearch,
} from "@/features/inventory/transfer-register-model"
import { TransfersWorkspace } from "@/features/inventory/transfers-workspace"
import {
  optionalSearchChoice,
  optionalSearchText,
  useBatchedSearchPatch,
} from "@/lib/route-search"
import { sortValues } from "@/lib/register-state"

/**
 * `/transfers`: the transfers register. `create` opens New transfer;
 * `transfer` opens that transfer's sheet. Defaults stay out of the URL.
 */
export const Route = createFileRoute("/_app/transfers")({
  validateSearch: (search: Record<string, unknown>): TransferSearch => ({
    create:
      search.create === true || search.create === "true" ? true : undefined,
    view: optionalSearchChoice(
      search.view,
      TRANSFER_VIEW_VALUES.filter((view) => view !== "all")
    ),
    q: optionalSearchText(search.q),
    location: optionalSearchText(search.location),
    sort: optionalSearchChoice(search.sort, sortValues(TRANSFER_SORT_KEYS)),
    transfer: optionalSearchText(search.transfer),
  }),
  component: TransfersRoute,
})

function TransfersRoute() {
  const search = Route.useSearch()
  const navigate = useNavigate({ from: Route.fullPath })
  const writeSearch = useBatchedSearchPatch<TransferSearch>(
    (patch) =>
      void navigate({
        search: (previous) => ({ ...previous, ...patch }),
        replace: true,
      })
  )
  return (
    <TransfersWorkspace
      createRequested={search.create}
      search={search}
      onSearchChange={writeSearch}
      onSearchPush={(patch) =>
        void navigate({ search: (previous) => ({ ...previous, ...patch }) })
      }
    />
  )
}
