import {
  Calendar03Icon,
  CalendarCheckIn01Icon,
  Note01Icon,
} from "@hugeicons/core-free-icons"

import { AppSelect } from "@/components/app-select"
import { DatePickerField } from "@/components/date-picker-field"
import { ErrorAlert } from "@/components/query-state"
import { RecordFieldRow } from "@/components/record-profile"
import { FieldError } from "@/components/ui/field"
import { Textarea } from "@/components/ui/textarea"
import type { useTransactionDate } from "@/lib/use-transaction-date"
import type { OpenPeriod, Period } from "@/lib/types"

/**
 * The date of a one-sheet task in the record row shape: "Today" until the
 * person picks an earlier date, then the reason row the server asks for.
 * The accounting period follows the date and only shows as a row when it
 * cannot be chosen on its own (none or several open periods hold the date)
 * or the person changed it. Rules, chronology and posting stay with
 * `useTransactionDate` and the server; errors show after the first submit
 * or once the date was changed.
 */
export function PostingDateRows({
  date,
  idPrefix,
  pending = false,
  showErrors = false,
  period,
}: {
  date: ReturnType<typeof useTransactionDate>
  idPrefix: string
  pending?: boolean
  /** True after the first submit attempt. */
  showErrors?: boolean
  /** Omit when the task has no accounting period choice. */
  period?: {
    value: string
    onChange: (value: string) => void
    periods: readonly (OpenPeriod | Period)[] | undefined
    /** `isDefault` from `useDefaultPeriod`: the row stays hidden while true. */
    automatic: boolean
    /** Shown under the row, e.g. "Choose an open accounting period." */
    error?: string | null
  }
}) {
  const dateId = `${idPrefix}-transaction-date`
  const reasonId = `${idPrefix}-backdate-reason`
  const periodId = `${idPrefix}-period`
  const { rules, state, draft } = date
  const earliest = rules?.period
    ? [rules.period.startsOn, rules.earliestAllowedDate]
        .filter((value): value is string => Boolean(value))
        .sort()
        .at(-1)
    : undefined
  const latest = rules?.period
    ? [rules.period.endsOn, rules.businessToday].sort().at(0)
    : rules?.businessToday
  const dateError = showErrors || draft.date !== "" ? state.dateError : null
  const reasonError =
    showErrors || draft.reason !== "" ? state.reasonError : null
  const showReason =
    draft.reason !== "" ||
    (state.historical &&
      Boolean(rules?.canBackdate) &&
      !rules?.historicalUnsupportedReason)
  // A task that cannot take an earlier date (no workflow, the shop has
  // backdating off, or rules not loaded yet) shows plain "Today", not a
  // disabled picker.
  const fixedToday = draft.date === "" && !rules?.canBackdate
  const periodError = period?.error ?? null
  const showPeriod = Boolean(
    period && (!period.value || !period.automatic || periodError)
  )

  return (
    <>
      {date.error ? (
        <ErrorAlert
          error={date.error}
          onRetry={() => void date.refresh()}
          recovery="The date rules are unavailable. Your changes are kept."
        />
      ) : null}
      <RecordFieldRow
        icon={Calendar03Icon}
        label="Date"
        htmlFor={dateId}
        labelWidth="wide"
        invalid={Boolean(dateError)}
      >
        {fixedToday ? (
          <output id={dateId} className="flex h-9 items-center text-foreground">
            Today
          </output>
        ) : (
          <DatePickerField
            id={dateId}
            label="Date"
            labelHidden
            value={draft.date}
            onChange={(value) =>
              date.setDraft({
                ...draft,
                date: value === rules?.businessToday ? "" : value,
              })
            }
            placeholder="Today"
            clearable={draft.date !== ""}
            minDate={earliest}
            maxDate={latest}
            disabled={pending || !rules || !rules.canBackdate}
            aria-invalid={Boolean(dateError)}
            aria-describedby={dateError ? `${dateId}-error` : undefined}
          />
        )}
        {dateError ? (
          <FieldError id={`${dateId}-error`}>{dateError}</FieldError>
        ) : null}
      </RecordFieldRow>
      {showReason ? (
        <RecordFieldRow
          icon={Note01Icon}
          label="Reason for earlier date"
          htmlFor={reasonId}
          labelWidth="wide"
          invalid={Boolean(reasonError)}
        >
          <Textarea
            id={reasonId}
            value={draft.reason}
            disabled={pending || !rules}
            required={state.historical}
            aria-invalid={Boolean(reasonError)}
            aria-describedby={reasonError ? `${reasonId}-error` : undefined}
            onChange={(event) =>
              date.setDraft({ ...draft, reason: event.target.value })
            }
          />
          {reasonError ? (
            <FieldError id={`${reasonId}-error`}>{reasonError}</FieldError>
          ) : null}
        </RecordFieldRow>
      ) : null}
      {period && showPeriod ? (
        <RecordFieldRow
          icon={CalendarCheckIn01Icon}
          label="Accounting period"
          htmlFor={periodId}
          labelWidth="wide"
          invalid={Boolean(periodError)}
        >
          <AppSelect
            id={periodId}
            value={period.value}
            onChange={period.onChange}
            disabled={pending}
            placeholder="Open period"
            options={(period.periods ?? [])
              .filter(
                (choice) => !("status" in choice) || choice.status === "open"
              )
              .map((choice) => ({
                value: choice.id,
                label: `${choice.name} ${choice.starts_on}`,
              }))}
            aria-invalid={Boolean(periodError)}
            aria-describedby={periodError ? `${periodId}-error` : undefined}
          />
          {periodError ? (
            <FieldError id={`${periodId}-error`}>{periodError}</FieldError>
          ) : null}
        </RecordFieldRow>
      ) : null}
    </>
  )
}
