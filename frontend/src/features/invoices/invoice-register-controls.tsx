import { useId } from "react"

import { MoneyText } from "@/components/money-text"
import { Checkbox } from "@/components/ui/checkbox"
import { Field, FieldLabel, FieldLegend, FieldSet } from "@/components/ui/field"
import type { SalesSummary } from "@/lib/types"
import {
  INVOICE_PAYMENT_FILTERS,
  type InvoicePaymentFilter,
} from "./invoice-search"
import { paymentFilterLabel } from "./invoice-views"

/**
 * Payment status checkboxes for the Filter popover. Counts and amounts come
 * from the server summary for the same date scope; none show while it loads
 * or if it fails.
 */
export function PaymentStatusFilter({
  value,
  onChange,
  summary,
}: {
  value: readonly InvoicePaymentFilter[]
  onChange: (value: InvoicePaymentFilter[]) => void
  summary: SalesSummary | undefined
}) {
  const id = useId()
  return (
    <FieldSet>
      <FieldLegend variant="label">Payment status</FieldLegend>
      {INVOICE_PAYMENT_FILTERS.map((state) => {
        const checked = value.includes(state)
        const bucket = summary?.[state]
        return (
          <Field key={state} orientation="horizontal">
            <Checkbox
              id={`${id}-${state}`}
              checked={checked}
              onCheckedChange={(next) =>
                onChange(
                  next === true
                    ? [...value, state]
                    : value.filter((item) => item !== state)
                )
              }
            />
            <FieldLabel htmlFor={`${id}-${state}`} className="flex-1">
              <span className="flex flex-1 items-center justify-between gap-2">
                <span>{paymentFilterLabel(state)}</span>
                {bucket ? (
                  <span className="text-xs font-normal text-muted-foreground tabular-nums">
                    {bucket.count} · <MoneyText value={bucket.amount} />
                  </span>
                ) : null}
              </span>
            </FieldLabel>
          </Field>
        )
      })}
    </FieldSet>
  )
}
