import { DatePickerField } from "@/components/date-picker-field"
import { StatusDot } from "@/components/register-cells"
import type { RegisterRecordStatus } from "@/lib/api-registers"
import { recordStatusLabel } from "./register-state"

/**
 * The date range Filters fields and the record status dot, shared by the
 * Payments, Expenses and Trade-ins registers (state and words live in
 * `register-state.ts`; their List is `RegisterList`).
 */

/** The From and To business dates inside a register's Filters. */
export function DateRangeFields({
  idPrefix,
  from,
  to,
  onChange,
}: {
  idPrefix: string
  from: string | undefined
  to: string | undefined
  onChange: (patch: { from?: string; to?: string }) => void
}) {
  return (
    <>
      <DatePickerField
        id={`${idPrefix}-from`}
        label="From"
        value={from ?? ""}
        maxDate={to}
        onChange={(value) => onChange({ from: value || undefined })}
      />
      <DatePickerField
        id={`${idPrefix}-to`}
        label="To"
        value={to ?? ""}
        minDate={from}
        onChange={(value) => onChange({ to: value || undefined })}
      />
    </>
  )
}

/** Saved or Cancelled, as a dot and a word. */
export function RecordStatusDot({ status }: { status: RegisterRecordStatus }) {
  return (
    <StatusDot tone={status === "cancelled" ? "destructive" : "success"}>
      {recordStatusLabel(status)}
    </StatusDot>
  )
}
