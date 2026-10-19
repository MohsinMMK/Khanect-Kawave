import { createFileRoute, redirect } from "@tanstack/react-router"

import { prefetchParty } from "@/lib/prefetch"
import type { Party } from "@/lib/types"

/**
 * Old profile links (sidebar entries saved before the side sheets, invoice
 * and document links) open the customer's or supplier's sheet on its
 * register. `from` picks the register for a party that is both; without the
 * party (a failed load) Customers shows the sheet and its own retry.
 */
export const Route = createFileRoute("/_app/parties/$partyId")({
  validateSearch: (
    search: Record<string, unknown>
  ): { from?: "customer" | "supplier" } =>
    search.from === "customer" || search.from === "supplier"
      ? { from: search.from }
      : {},
  loaderDeps: ({ search }) => ({ from: search.from }),
  loader: async ({ context, params, deps }) => {
    const party: Party | undefined = await prefetchParty(
      context.queryClient,
      params.partyId
    ).catch(() => undefined)
    const supplier = party
      ? party.is_supplier && (deps.from === "supplier" || !party.is_customer)
      : deps.from === "supplier"
    const archived = party ? !party.is_active : false
    if (supplier)
      throw redirect({
        to: "/suppliers",
        search: {
          supplier: params.partyId,
          view: archived ? "archived" : undefined,
        },
        replace: true,
      })
    throw redirect({
      to: "/customers",
      search: {
        customer: params.partyId,
        view: archived ? "archived" : undefined,
      },
      replace: true,
    })
  },
})
