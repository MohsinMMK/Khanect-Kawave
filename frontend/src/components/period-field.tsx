import { useQuery } from "@tanstack/react-query"

import { AppSelect } from "@/components/app-select"
import { ErrorAlert } from "@/components/query-state"
import { Field, FieldLabel } from "@/components/ui/field"
import { fetchOpenPeriods, fetchPeriods } from "@/lib/api"
import { periodOptionLabel } from "@/lib/period-label"
import { keys } from "@/lib/query-keys"

export function PeriodField({
  id,
  value,
  onChange,
  openOnly = true,
}: {
  id: string
  value: string
  onChange: (value: string) => void
  openOnly?: boolean
}) {
  const periods = useQuery({
    queryKey: openOnly ? keys.openPeriods : keys.periods,
    queryFn: openOnly ? fetchOpenPeriods : fetchPeriods,
  })
  if (periods.isError) {
    return (
      <ErrorAlert
        error={periods.error}
        title="Accounting period status unavailable"
        recovery="Cannot load the accounting periods. Try again before saving."
        onRetry={() => void periods.refetch()}
        isRetrying={periods.isFetching}
      />
    )
  }
  return (
    <Field>
      <FieldLabel htmlFor={id}>Accounting period</FieldLabel>
      <AppSelect
        id={id}
        value={value}
        onChange={onChange}
        placeholder={openOnly ? "Open period" : "Accounting period"}
        options={(periods.data ?? [])
          .filter(
            (period) =>
              !openOnly || !("status" in period) || period.status === "open"
          )
          .map((period) => ({
            value: period.id,
            label: periodOptionLabel(period),
          }))}
      />
    </Field>
  )
}
