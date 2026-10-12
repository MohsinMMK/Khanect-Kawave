import {
  Field,
  FieldDescription,
  FieldLabel,
  FieldLegend,
  FieldSet,
} from "@/components/ui/field"
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group"

import type { PartyEntityType } from "@/lib/types"
export type { PartyEntityType } from "@/lib/types"

/** Classification is explicit; roles, contacts and purchase quantities never infer it. */
export function PartyEntityFields({
  idPrefix,
  value,
  onChange,
  disabled = false,
  partyLabel = "buyer",
}: {
  idPrefix: string
  value: PartyEntityType
  onChange: (value: "person" | "company") => void
  disabled?: boolean
  /** What the record is to the shop, e.g. "buyer" or "supplier". */
  partyLabel?: string
}) {
  const legendId = `${idPrefix}-entity-legend`
  const descriptionId = `${idPrefix}-entity-description`
  return (
    <FieldSet density="compact" disabled={disabled}>
      <FieldLegend id={legendId} variant="label">
        Person or company
      </FieldLegend>
      <RadioGroup
        aria-labelledby={legendId}
        aria-describedby={descriptionId}
        value={value === "unknown" ? null : value}
        disabled={disabled}
        onValueChange={(next) => {
          if (next === "person" || next === "company") onChange(next)
        }}
        className="grid-cols-2"
      >
        <Field orientation="horizontal">
          <RadioGroupItem id={`${idPrefix}-person`} value="person" />
          <FieldLabel htmlFor={`${idPrefix}-person`}>Person</FieldLabel>
        </Field>
        <Field orientation="horizontal">
          <RadioGroupItem id={`${idPrefix}-company`} value="company" />
          <FieldLabel htmlFor={`${idPrefix}-company`}>Company</FieldLabel>
        </Field>
      </RadioGroup>
      <FieldDescription id={descriptionId}>
        {value === "unknown"
          ? `Not classified. Choose a type when you know who the ${partyLabel} is.`
          : value === "company"
            ? `The company is the ${partyLabel}. Its contact person is recorded separately.`
            : `The person is the ${partyLabel}.`}
      </FieldDescription>
    </FieldSet>
  )
}
