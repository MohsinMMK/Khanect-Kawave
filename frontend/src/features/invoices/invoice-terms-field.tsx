import { useId, useState } from "react"

import { DatePickerField } from "@/components/date-picker-field"
import { Button } from "@/components/ui/button"
import {
  Field,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
} from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import { MAX_PAYMENT_TERMS_DAYS } from "@/lib/payment-terms"
import {
  addCalendarDays,
  formatDueDate,
  invoiceTermsError,
  plannedInvoiceTerms,
  plannedTermsText,
  type InvoiceTermsChoice,
  type InvoiceTermsMode,
} from "./invoice-terms"

const MODES: readonly { value: InvoiceTermsMode; label: string }[] = [
  { value: "customer", label: "Customer terms" },
  { value: "days", label: "Terms in days" },
  { value: "date", label: "Specific date" },
]

/**
 * Payment terms of a customer invoice: a one-line summary ("Due 7 Nov 2026 ·
 * 30-day terms (customer terms)") with Change, which opens an inline editor
 * choosing Customer terms, Terms in days (0–3650) or a Specific date (from
 * the invoice date up to 3650 days later). Dates are Qatar business dates;
 * the server recomputes and freezes them when the invoice is posted.
 */
export function InvoiceTermsField({
  customerTermsDays,
  invoiceDate,
  value,
  onChange,
  disabled = false,
}: {
  /** The customer's effective payment terms in days. */
  customerTermsDays: number
  /** Planned invoice date (today in Qatar), or null while unknown. */
  invoiceDate: string | null
  value: InvoiceTermsChoice
  onChange: (value: InvoiceTermsChoice) => void
  disabled?: boolean
}) {
  const id = useId()
  const [editing, setEditing] = useState(false)
  const planned = plannedInvoiceTerms(customerTermsDays, value, invoiceDate)
  const error = invoiceTermsError(value, invoiceDate)
  const summaryId = `${id}-summary`
  const editorId = `${id}-editor`
  const errorId = `${id}-error`
  const latestDate = invoiceDate
    ? (addCalendarDays(invoiceDate, MAX_PAYMENT_TERMS_DAYS) ?? undefined)
    : undefined

  function choose(mode: InvoiceTermsMode) {
    onChange({ ...value, mode })
  }

  return (
    <div data-slot="invoice-terms" className="flex min-w-0 flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <p id={summaryId} className="min-w-0 text-sm" aria-live="polite">
          <span className="text-muted-foreground">Payment terms: </span>
          {plannedTermsText(planned)}
        </p>
        <Button
          type="button"
          variant="link"
          size="text-link"
          disabled={disabled}
          aria-expanded={editing}
          aria-controls={editing ? editorId : undefined}
          aria-describedby={summaryId}
          onClick={() => setEditing((open) => !open)}
        >
          {editing ? "Done" : "Change"}
        </Button>
      </div>
      {editing ? (
        <FieldGroup id={editorId} density="compact">
          <Field>
            <Label id={`${id}-mode`}>Payment terms for this invoice</Label>
            <ToggleGroup
              aria-labelledby={`${id}-mode`}
              value={[value.mode]}
              variant="outline"
              disabled={disabled}
              onValueChange={(values) => {
                const next = MODES.find((mode) => mode.value === values[0])
                // Selecting the active choice again keeps it selected.
                if (next) choose(next.value)
              }}
            >
              {MODES.map((mode) => (
                <ToggleGroupItem key={mode.value} value={mode.value}>
                  {mode.label}
                </ToggleGroupItem>
              ))}
            </ToggleGroup>
            <FieldDescription>
              Customer terms: {customerTermsDays} days, from the customer
              profile. A change applies to this invoice only.
            </FieldDescription>
          </Field>
          {value.mode === "days" ? (
            <Field data-invalid={error ? true : undefined}>
              <FieldLabel htmlFor={`${id}-days`}>
                Days after the invoice date
              </FieldLabel>
              <Input
                id={`${id}-days`}
                value={value.days}
                inputMode="numeric"
                autoComplete="off"
                disabled={disabled}
                aria-invalid={error ? true : undefined}
                aria-describedby={error ? errorId : undefined}
                onChange={(event) =>
                  onChange({ ...value, days: event.target.value })
                }
              />
              {error ? (
                <FieldError id={errorId}>{error}</FieldError>
              ) : (
                <FieldDescription>
                  Whole days from 0 to {MAX_PAYMENT_TERMS_DAYS}.
                </FieldDescription>
              )}
            </Field>
          ) : null}
          {value.mode === "date" ? (
            <div className="flex min-w-0 flex-col gap-2">
              <DatePickerField
                id={`${id}-due`}
                label="Due date"
                value={value.dueOn}
                placeholder="Choose a due date"
                clearable={false}
                minDate={invoiceDate ?? undefined}
                maxDate={latestDate}
                disabled={disabled}
                aria-invalid={error ? true : undefined}
                aria-describedby={error ? errorId : undefined}
                onChange={(dueOn) => onChange({ ...value, dueOn })}
              />
              {error ? (
                <FieldError id={errorId}>{error}</FieldError>
              ) : invoiceDate ? (
                <FieldDescription>
                  From the invoice date ({formatDueDate(invoiceDate)}) up to{" "}
                  {MAX_PAYMENT_TERMS_DAYS} days later.
                </FieldDescription>
              ) : null}
            </div>
          ) : null}
        </FieldGroup>
      ) : error ? (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      ) : null}
    </div>
  )
}
