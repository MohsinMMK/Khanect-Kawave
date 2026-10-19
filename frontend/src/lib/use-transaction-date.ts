import { useState } from "react"
import { useQueries, useQuery, useQueryClient } from "@tanstack/react-query"
import { fetchLotSettings, fetchOpenPeriods, fetchPromotions } from "@/lib/api"
import { keys } from "@/lib/query-keys"
import { businessQueryKey } from "@/lib/session-runtime"
import { fetchTransactionDateReadiness } from "./transaction-date-api"
import {
  emptyTransactionDateDraft,
  transactionDateInput,
  transactionDateState,
  type TransactionDateDraft,
  type TransactionDateInput,
  type TransactionDateRules,
  type TransactionDateWorkflow,
} from "./transaction-date"

/** Advisory controls only; authorization, chronology and replay are server-owned. */
export function useTransactionDate(
  periodId: string,
  {
    workflow,
    unsupportedReason = null,
    variantIds = [],
  }: {
    workflow?: TransactionDateWorkflow
    unsupportedReason?: string | null
    variantIds?: string[]
  }
) {
  const queryClient = useQueryClient()
  const readinessKey = keys.transactionDate
  const periodsKey = keys.openPeriods
  const readiness = useQuery({
    queryKey: readinessKey,
    queryFn: fetchTransactionDateReadiness,
    enabled: Boolean(workflow),
    staleTime: 0,
  })
  const periods = useQuery({
    queryKey: periodsKey,
    queryFn: fetchOpenPeriods,
    enabled: Boolean(workflow),
    staleTime: 0,
  })
  const [draft, setDraft] = useState<TransactionDateDraft>({
    ...emptyTransactionDateDraft,
  })
  const observed = readiness.data
  const historical = Boolean(
    observed && draft.date && draft.date < observed.today
  )
  const checkEligibility = Boolean(
    historical &&
    observed?.historical_posting_enabled &&
    observed.can_post_historical &&
    !unsupportedReason
  )
  const lots = useQueries({
    queries: [...new Set(variantIds)].map((id) => ({
      queryKey: businessQueryKey(["transaction-date", "lot-settings", id]),
      queryFn: () => fetchLotSettings(id),
      enabled: checkEligibility,
      staleTime: 0,
    })),
  })
  const promotions = useQuery({
    queryKey: businessQueryKey(["transaction-date", "configured-promotions"]),
    queryFn: fetchPromotions,
    enabled: checkEligibility && workflow === "sale",
    staleTime: 0,
  })
  let eligibilityError = unsupportedReason
  if (!eligibilityError && checkEligibility) {
    if (
      lots.some(
        (query) =>
          !query.isSuccess ||
          typeof query.data?.lot_tracking !== "boolean" ||
          typeof query.data?.expiry_tracking !== "boolean"
      ) ||
      (workflow === "sale" &&
        (!promotions.isSuccess || !Array.isArray(promotions.data)))
    )
      eligibilityError =
        "Past-dated entries cannot be checked for these items right now. Reload and try again."
    else if (
      lots.some(
        (query) => query.data?.lot_tracking || query.data?.expiry_tracking
      )
    )
      eligibilityError =
        "Items with batch or expiry tracking can only use today’s date."
    else if (workflow === "sale" && promotions.data?.length)
      eligibilityError = "Items with a promotion can only use today’s date."
  }
  if (observed && !observed.historical_posting_enabled)
    eligibilityError = "Past-dated entries are not turned on for this shop."
  if (
    observed &&
    workflow &&
    workflow !== "sale" &&
    workflow !== "purchase" &&
    workflow !== "opening" &&
    !observed.historical_money_operations.includes(workflow)
  )
    eligibilityError = "This kind of payment cannot use an earlier date."
  const period = periods.data?.find((item) => item.id === periodId)
  const rules: TransactionDateRules | null =
    observed && !readiness.isError && !periods.isError
      ? {
          businessToday: observed.today,
          period: period
            ? {
                startsOn: period.starts_on,
                endsOn: period.ends_on,
                isOpen: !("status" in period) || period.status === "open",
              }
            : null,
          earliestAllowedDate: observed.earliest_transaction_date,
          // Without a workflow the request carries no date, so the shared
          // cache filled by another page must not unlock the picker.
          canBackdate:
            Boolean(workflow) &&
            observed.can_post_historical &&
            observed.historical_posting_enabled,
          historicalUnsupportedReason: eligibilityError,
          reasonCharacterLimit: observed.reason_max_length,
        }
      : null
  const state = transactionDateState(draft, rules)
  const fingerprint = JSON.stringify({ periodId, draft })
  const [attempted, setAttempted] = useState<{
    fingerprint: string
    input: TransactionDateInput
  } | null>(null)
  const retry = attempted?.fingerprint === fingerprint
  function prepare() {
    if (!workflow) return {}
    if (retry) return attempted!.input
    if (workflow && !state.valid)
      throw new Error(
        state.dateError || state.reasonError || "Check the date before saving."
      )
    const input = transactionDateInput(draft)
    setAttempted({ fingerprint, input })
    return input
  }
  function reset() {
    setAttempted(null)
    setDraft({ ...emptyTransactionDateDraft })
  }
  async function refresh() {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: readinessKey }),
      queryClient.invalidateQueries({ queryKey: periodsKey }),
    ])
  }
  return {
    draft,
    setDraft,
    rules,
    state,
    prepare,
    reset,
    refresh,
    canPost: !workflow || retry || state.valid,
    error: readiness.error || periods.error,
    isPending: Boolean(workflow) && (readiness.isPending || periods.isPending),
    reviewDate: draft.date || "Today (Qatar time)",
    dirty: Boolean(draft.date || draft.reason),
  }
}
