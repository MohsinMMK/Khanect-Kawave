import { useRef, useState, type ReactNode } from "react"
import { useQueryClient, type QueryKey } from "@tanstack/react-query"
import { toast } from "sonner"
import { postSale } from "@/lib/api"
import { ApiRequestError, isDefiniteRejection } from "@/lib/http"
import { UNCERTAIN_OUTCOME_MESSAGE } from "@/lib/plain-messages"
import { keys } from "@/lib/query-keys"
import { businessQueryKey, sessionRuntime } from "@/lib/session-runtime"
import type { DocumentView } from "@/lib/types"
import { useBusinessMutation } from "@/lib/use-business-mutation"
import type { SaleCommand } from "./sale-lines"

export type SaleReviewEntry = { label: string; value: ReactNode }

type DefiniteRejectionCodes = Parameters<typeof isDefiniteRejection>[1]

/** Counter-sale rejection codes beyond the shared definite set. */
const SALE_REJECTION_CODES: DefiniteRejectionCodes = {
  400: ["unbalanced_journal"],
  409: ["pos_held_cart_changed", "pos_held_cart_closed"],
}

/**
 * Registers, stock, till, balances and Home totals refreshed after a posted
 * sale. Read at call time so each key belongs to the current business; every
 * prefix is business-scoped so it matches the cached queries (including the
 * invoice summary cards and follow-up under `documents`).
 */
export function salePostedQueryKeys(): QueryKey[] {
  return [
    businessQueryKey(["documents"]),
    businessQueryKey(["devices"]),
    keys.variants,
    keys.sellVariants,
    keys.cash,
    keys.sellCash,
    keys.posHeldCarts,
    keys.parties,
    keys.sellCustomers,
    keys.homeSummary,
    keys.operationalAlerts,
    businessQueryKey(["reports"]),
    businessQueryKey(["due-queue"]),
    keys.deviceWarranties,
  ]
}

async function postSaleDocument(command: SaleCommand): Promise<DocumentView> {
  const document = await postSale(command)
  if (
    !document ||
    typeof document.id !== "string" ||
    !document.id ||
    typeof document.doc_number !== "string" ||
    !document.doc_number
  ) {
    throw new ApiRequestError(UNCERTAIN_OUTCOME_MESSAGE, 502)
  }
  return document
}

/**
 * Owns one sale posting attempt: the frozen attempted command and its review
 * facts, the unknown-outcome lock, definite-rejection rules and the refresh
 * after an authoritative success.
 *
 * - An uncertain outcome (transport, malformed or unrecognized error, or any
 *   error after an earlier uncertainty) retains the exact command; `submit`
 *   then resends it unchanged.
 * - A recognized application rejection before any uncertainty releases the
 *   command and calls `onRejected` so the caller can return to editing.
 * - Callbacks from a retired session generation are ignored.
 */
export function useSalePosting({
  onGuardChange,
  onRejected,
  onPosted,
  rejectionCodes = SALE_REJECTION_CODES,
}: {
  onGuardChange?: (guarded: boolean) => void
  onRejected: (error: unknown) => void
  onPosted: (document: DocumentView) => void
  /**
   * Extra application error codes, by status, that prove the attempt did
   * not commit. Defaults to the counter sale's set.
   */
  rejectionCodes?: DefiniteRejectionCodes
}) {
  const queryClient = useQueryClient()
  const taskEpoch = useRef(sessionRuntime.getSnapshot().epoch)
  const attemptedCommand = useRef<SaleCommand | null>(null)
  const dispatchPending = useRef(false)
  const outcomeUnknown = useRef(false)
  const authoritativeSuccess = useRef(false)
  const [uncertain, setUncertain] = useState(false)
  const [attemptedReview, setAttemptedReview] = useState<
    SaleReviewEntry[] | null
  >(null)

  const mutation = useBusinessMutation({
    mutationFn: postSaleDocument,
    onError: (error) => {
      if (
        sessionRuntime.getSnapshot().epoch !== taskEpoch.current ||
        authoritativeSuccess.current
      )
        return
      // The server replays an earlier committed attempt before it locks the
      // held cart, so a held-cart conflict proves this key never committed:
      // it ends the attempt even after an uncertain outcome, and Reload can
      // load the cart's current version.
      const heldCartEnded =
        error instanceof ApiRequestError &&
        error.status === 409 &&
        (error.code === "pos_held_cart_changed" ||
          error.code === "pos_held_cart_closed")
      const keepCommand =
        !heldCartEnded &&
        (outcomeUnknown.current || !isDefiniteRejection(error, rejectionCodes))
      outcomeUnknown.current = keepCommand
      setUncertain(keepCommand)
      if (keepCommand) return
      attemptedCommand.current = null
      setAttemptedReview(null)
      onRejected(error)
    },
    onSettled: () => {
      dispatchPending.current = false
      if (sessionRuntime.getSnapshot().epoch === taskEpoch.current)
        onGuardChange?.(attemptedCommand.current !== null)
    },
    onSuccess: async (document) => {
      authoritativeSuccess.current = true
      attemptedCommand.current = null
      outcomeUnknown.current = false
      setUncertain(false)
      setAttemptedReview(null)
      toast.success(`Sale ${document.doc_number} complete`)
      queryClient.setQueryData(keys.document(document.id), document)
      onPosted(document)
      // Refresh the page beneath the panel as well as stock, till and balances.
      const refreshResults = await Promise.allSettled(
        salePostedQueryKeys().map((queryKey) =>
          queryClient.invalidateQueries({ queryKey })
        )
      )
      if (
        sessionRuntime.getSnapshot().epoch === taskEpoch.current &&
        refreshResults.some((result) => result.status === "rejected")
      )
        toast.warning("Sale saved. Reload the page to see the latest totals.")
    },
  })

  /**
   * Posts the sale. A retained (uncertain) command is resent unchanged;
   * otherwise `prepare` builds a new frozen command and its review facts, or
   * returns null to cancel before dispatch.
   */
  function submit(
    prepare: () => {
      command: Readonly<SaleCommand>
      review: SaleReviewEntry[]
    } | null
  ) {
    if (
      dispatchPending.current ||
      authoritativeSuccess.current ||
      sessionRuntime.getSnapshot().epoch !== taskEpoch.current
    )
      return
    if (attemptedCommand.current) {
      dispatchPending.current = true
      onGuardChange?.(true)
      mutation.mutate(attemptedCommand.current)
      return
    }
    const prepared = prepare()
    if (!prepared) return
    setAttemptedReview(prepared.review)
    attemptedCommand.current = prepared.command
    dispatchPending.current = true
    onGuardChange?.(true)
    mutation.mutate(prepared.command)
  }

  /** True while a request is in flight or an attempted command is retained. */
  function isRetained(): boolean {
    return dispatchPending.current || attemptedCommand.current !== null
  }

  return {
    submit,
    isRetained,
    isPending: mutation.isPending,
    error: mutation.error,
    uncertain,
    attemptedReview,
  }
}
