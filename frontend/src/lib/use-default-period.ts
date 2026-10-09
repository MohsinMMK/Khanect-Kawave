import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { isTransactionDate } from "./transaction-date"
import type { OpenPeriod, Period } from "./types"

type PeriodChoice = OpenPeriod | Period

/** The only open period containing the date, or "" when none or several do. */
export function defaultPeriodId(
  periods: readonly PeriodChoice[] | undefined,
  effectiveDate: string | null | undefined
): string {
  if (!periods || !effectiveDate || !isTransactionDate(effectiveDate)) return ""
  const matching = periods.filter(
    (period) =>
      (!("status" in period) || period.status === "open") &&
      isTransactionDate(period.starts_on) &&
      isTransactionDate(period.ends_on) &&
      period.starts_on <= effectiveDate &&
      effectiveDate <= period.ends_on
  )
  return matching.length === 1 ? matching[0]!.id : ""
}

/** Auto selections may follow the date; an explicit choice, including clearing, owns the selector. */
export function useDefaultPeriod({
  periods,
  effectiveDate,
  value,
  onChange,
  locked = false,
}: {
  periods: readonly PeriodChoice[] | undefined
  effectiveDate: string | null | undefined
  value: string
  onChange: (value: string) => void
  locked?: boolean
}) {
  // Set only from event handlers; read during render for isDefault.
  const [touched, setTouched] = useState(false)
  const automaticValue = useRef<string | null>(null)
  const markTouched = useCallback(() => setTouched(true), [])
  /** Forget a manual choice, e.g. when a completed task starts another. */
  const reset = useCallback(() => {
    automaticValue.current = null
    setTouched(false)
  }, [])
  const derived = useMemo(
    () => defaultPeriodId(periods, effectiveDate),
    [periods, effectiveDate]
  )
  const ready = Boolean(
    periods && effectiveDate && isTransactionDate(effectiveDate)
  )

  useEffect(() => {
    if (locked || touched || !ready) return
    if (value && value !== automaticValue.current) return
    if (derived === value) return
    automaticValue.current = derived
    onChange(derived)
  }, [derived, ready, value, onChange, locked, touched])

  // An automatic default is not user input: drafts must not count it as an edit.
  const isDefault = !touched && value !== "" && value === derived

  return { markTouched, reset, isDefault }
}
