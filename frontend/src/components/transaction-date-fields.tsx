import { DatePickerField } from "@/components/date-picker-field"
import {
  Field,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
} from "@/components/ui/field"
import { Textarea } from "@/components/ui/textarea"
import {
  transactionDateState,
  type TransactionDateDraft,
  type TransactionDateRules,
} from "@/lib/transaction-date"

/** Controlled draft only. Root forms retain server errors and own posting/idempotency. */
export function TransactionDateFields({
  idPrefix,
  value,
  onChange,
  rules,
  pending = false,
  serverError,
}: {
  idPrefix: string
  value: TransactionDateDraft
  onChange: (value: TransactionDateDraft) => void
  rules: TransactionDateRules | null
  pending?: boolean
  serverError?: string | null
}) {
  const state = transactionDateState(value, rules)
  const dateId = `${idPrefix}-transaction-date`
  const reasonId = `${idPrefix}-backdate-reason`
  const earliest = rules?.period
    ? [rules.period.startsOn, rules.earliestAllowedDate]
        .filter((date): date is string => Boolean(date))
        .sort()
        .at(-1)
    : undefined
  const latest = rules?.period
    ? [rules.period.endsOn, rules.businessToday].sort().at(0)
    : rules?.businessToday
  return (
    <FieldGroup density="form-compact">
      <Field data-invalid={Boolean(state.dateError) || undefined}>
        <FieldLabel htmlFor={dateId}>Date</FieldLabel>
        <DatePickerField
          id={dateId}
          label="Date"
          externalLabel
          clearable={false}
          placeholder="Choose a date"
          value={value.date || rules?.businessToday || ""}
          minDate={earliest}
          maxDate={latest}
          today={rules?.businessToday}
          disabled={
            pending || !rules || !state.effectiveDate || !rules.canBackdate
          }
          aria-invalid={Boolean(state.dateError)}
          aria-describedby={`${dateId}-help${state.dateError ? ` ${dateId}-error` : ""}`}
          onChange={(date) => onChange({ ...value, date })}
        />
        <FieldDescription id={`${dateId}-help`}>
          {value.date
            ? "Date in Qatar time. The time it is saved is recorded automatically."
            : "Defaults to today in Qatar time. The time it is saved is recorded automatically."}
          {rules?.period
            ? ` Accounting period: ${rules.period.startsOn} to ${rules.period.endsOn}.`
            : ""}
          {rules && !rules.canBackdate
            ? " Earlier date entry is unavailable for this action."
            : ""}
          {rules?.earliestAllowedDate
            ? ` The earliest date you can use is ${rules.earliestAllowedDate}.`
            : ""}
        </FieldDescription>
        {state.dateError ? (
          <FieldError id={`${dateId}-error`}>{state.dateError}</FieldError>
        ) : null}
      </Field>
      {rules?.historicalUnsupportedReason &&
      state.dateError !== rules.historicalUnsupportedReason ? (
        <p role="status" className="text-sm text-muted-foreground">
          {rules.historicalUnsupportedReason}
        </p>
      ) : null}
      {value.reason !== "" ||
      (state.historical &&
        rules?.canBackdate &&
        !rules.historicalUnsupportedReason) ? (
        <Field data-invalid={Boolean(state.reasonError) || undefined}>
          <FieldLabel htmlFor={reasonId}>Reason for earlier date</FieldLabel>
          <Textarea
            id={reasonId}
            value={value.reason}
            disabled={pending || !rules}
            required={state.historical}
            aria-invalid={Boolean(state.reasonError)}
            aria-describedby={
              state.reasonError ? `${reasonId}-error` : undefined
            }
            onChange={(event) =>
              onChange({ ...value, reason: event.target.value })
            }
          />
          {state.reasonError ? (
            <FieldError id={`${reasonId}-error`}>
              {state.reasonError}
            </FieldError>
          ) : null}
        </Field>
      ) : null}
      {rules?.canBackdate && !state.historical && state.valid ? (
        <p role="status" className="text-sm text-muted-foreground">
          Saving with today’s date means you cannot enter an earlier date
          afterward.
        </p>
      ) : null}
      {serverError ? (
        <p role="alert" className="text-sm text-destructive">
          {serverError}
        </p>
      ) : null}
    </FieldGroup>
  )
}
