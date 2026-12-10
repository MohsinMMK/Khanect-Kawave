import { defaultPeriodId } from "@/lib/use-default-period"
import { useTransactionDate } from "@/lib/use-transaction-date"
import { useEffect, useState } from "react"
import { fetchOpenPeriods } from "@/lib/api"
import { useAuth } from "@/lib/auth"
import { moneyEqual, zeroMoney } from "@/lib/money"
import type { UseQueryResult } from "@tanstack/react-query"

/** Whether More details is open, and what it says while closed. */
export function useMoreDetails({
  periods,
  periodId,
  periodUnavailable,
  openPeriodOptions,
  transactionDate,
  checkoutStep,
  memo,
  warrantyId,
  discount,
  discountError,
  discountReasonShown,
  manualDiscountReason,
  creditOverrideReason,
  creditReasonRequested,
  user,
}: {
  periods: UseQueryResult<Awaited<ReturnType<typeof fetchOpenPeriods>>>
  periodId: string
  periodUnavailable: boolean
  openPeriodOptions: { value: string; label: string }[]
  transactionDate: ReturnType<typeof useTransactionDate>
  checkoutStep: number
  memo: string
  warrantyId: string
  discount: string
  discountError: string | null
  discountReasonShown: boolean
  manualDiscountReason: string
  creditOverrideReason: string
  creditReasonRequested: boolean
  user: ReturnType<typeof useAuth>["user"]
}) {
  // Warranty, discount, date, accounting period and memo sit behind "More
  // details" (calm-flow rule 5). The section opens itself when something
  // there needs attention: no period can be preselected, the chosen one
  // became unavailable, the date rules failed or reject the date, an earlier
  // date is set, a warranty, discount, reason or memo is kept, or the owner's
  // sale came back over the credit limit. Once opened
  // it stays open so choosing a period never collapses it.
  const periodNeedsChoice =
    periods.isSuccess &&
    !periodId &&
    (!transactionDate.state.effectiveDate ||
      !defaultPeriodId(periods.data, transactionDate.state.effectiveDate))
  const moreDetailsNeedAttention =
    periodNeedsChoice ||
    periodUnavailable ||
    Boolean(transactionDate.error) ||
    Boolean(transactionDate.state.dateError) ||
    Boolean(transactionDate.state.reasonError) ||
    transactionDate.dirty ||
    memo.trim() !== "" ||
    warrantyId !== "" ||
    !moneyEqual(discount, zeroMoney()) ||
    Boolean(discountError) ||
    (discountReasonShown && manualDiscountReason.trim() !== "") ||
    creditOverrideReason.trim() !== "" ||
    (creditReasonRequested && user?.role === "owner")
  const [moreDetailsOpen, setMoreDetailsOpen] = useState(false)
  /* oxlint-disable react/set-state-in-effect -- latch More details open once something there needs attention */
  useEffect(() => {
    if (moreDetailsNeedAttention && checkoutStep === 1) setMoreDetailsOpen(true)
  }, [moreDetailsNeedAttention, checkoutStep])
  /* oxlint-enable react/set-state-in-effect */
  const moreDetailsExpanded =
    moreDetailsOpen || (moreDetailsNeedAttention && checkoutStep === 1)
  const moreDetailsSummary = [
    transactionDate.reviewDate,
    periodUnavailable
      ? undefined
      : openPeriodOptions.find((period) => period.value === periodId)?.label,
  ]
    .filter(Boolean)
    .join(" · ")

  return {
    setMoreDetailsOpen,
    moreDetailsExpanded,
    moreDetailsSummary,
  }
}
