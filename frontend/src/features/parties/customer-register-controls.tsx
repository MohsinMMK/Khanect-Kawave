import { useId } from "react"

import { Checkbox } from "@/components/ui/checkbox"
import { Field, FieldLabel, FieldLegend, FieldSet } from "@/components/ui/field"
import type { CustomerBalance } from "@/lib/types"
import { CUSTOMER_BALANCES } from "./customer-register-search"
import { customerBalanceLabel } from "./customer-register-views"

/** Balance checkboxes for the Filter popover; none chosen means all. */
export function CustomerBalanceFilter({
  value,
  onChange,
}: {
  value: readonly CustomerBalance[]
  onChange: (value: CustomerBalance[]) => void
}) {
  const id = useId()
  return (
    <FieldSet>
      <FieldLegend variant="label">Balance</FieldLegend>
      {CUSTOMER_BALANCES.map((state) => (
        <Field key={state} orientation="horizontal">
          <Checkbox
            id={`${id}-${state}`}
            checked={value.includes(state)}
            onCheckedChange={(next) =>
              onChange(
                next === true
                  ? [...value, state]
                  : value.filter((item) => item !== state)
              )
            }
          />
          <FieldLabel htmlFor={`${id}-${state}`} className="flex-1">
            {customerBalanceLabel(state)}
          </FieldLabel>
        </Field>
      ))}
    </FieldSet>
  )
}
