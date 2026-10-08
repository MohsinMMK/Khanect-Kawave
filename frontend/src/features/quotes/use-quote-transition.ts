import { useRef } from "react"
import { useQueryClient } from "@tanstack/react-query"

import {
  acceptSalesWork,
  cancelSalesWork,
  issueSalesQuotation,
} from "@/lib/api"
import { keys } from "@/lib/query-keys"
import type { SalesWorkItem } from "@/lib/types"
import { useBusinessMutation as useMutation } from "@/lib/use-business-mutation"

export type QuoteTransition =
  | { action: "issue" }
  | { action: "cancel" }
  | { action: "accept"; priceAction: "keep" | "refresh" }

/**
 * Legacy lifecycle commands (issue, accept with an explicit price choice,
 * cancel). One request at a time: a synchronous claim blocks a double click
 * or a same-event burst, and the claim lasts until the saved order and lists
 * have been refreshed.
 */
export function useQuoteTransition() {
  const queryClient = useQueryClient()
  const claim = useRef(false)
  const mutation = useMutation({
    mutationFn: async ({
      work,
      transition,
    }: {
      work: SalesWorkItem
      transition: QuoteTransition
    }) => {
      if (transition.action === "issue")
        return issueSalesQuotation(work.id, work.version)
      if (transition.action === "cancel")
        return cancelSalesWork(work.id, work.version)
      return acceptSalesWork(work.id, {
        expected_version: work.version,
        revalidation_token:
          transition.priceAction === "refresh"
            ? (work.refresh_revalidation_token ?? work.revalidation_token)
            : work.revalidation_token,
        price_action: transition.priceAction,
      })
    },
    onSuccess: async (item) => {
      queryClient.setQueryData(keys.salesWorkItem(item.id), item)
      await queryClient.invalidateQueries({ queryKey: keys.salesWork })
    },
    onSettled: () => {
      claim.current = false
    },
  })
  return {
    run(work: SalesWorkItem, transition: QuoteTransition, onDone?: () => void) {
      if (claim.current || mutation.isPending) return
      claim.current = true
      mutation.mutate({ work, transition }, { onSuccess: () => onDone?.() })
    },
    /** True while a command or its refresh is in flight (checked synchronously). */
    isLocked: () => claim.current || mutation.isPending,
    pending: mutation.isPending,
    error: mutation.error,
    pendingAction: mutation.isPending
      ? mutation.variables?.transition.action
      : undefined,
    reset: mutation.reset,
  }
}

export type QuoteTransitionState = ReturnType<typeof useQuoteTransition>

/** Refreshing to current prices needs a current price for every changed line. */
export function canRefreshPrices(work: SalesWorkItem): boolean {
  return (
    work.has_price_changes &&
    work.lines
      .filter((line) => line.price_changed)
      .every((line) => line.current_unit_price !== null)
  )
}
