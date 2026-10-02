import type { ChangeEvent } from "react"
import {
  Field,
  FieldDescription,
  FieldError,
  FieldLabel,
  FieldLegend,
  FieldSet,
} from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import {
  partyProfileErrors,
  partyProfileFields,
  type PartyCommercialProfile,
} from "@/lib/party-profile"

export function PartyProfileFields({
  idPrefix,
  value,
  onChange,
}: {
  idPrefix: string
  value: PartyCommercialProfile
  onChange: (value: PartyCommercialProfile) => void
}) {
  const errors = partyProfileErrors(value)
  return (
    <FieldSet density="form">
      <FieldLegend variant="label">Business identity (optional)</FieldLegend>
      <FieldDescription>
        Current profile for future documents. Issued documents keep the details
        recorded at issue.
      </FieldDescription>
      {partyProfileFields.map((field) => {
        const id = `${idPrefix}-${field.name}`
        const props = {
          id,
          value: value[field.name],
          "aria-invalid": Boolean(errors[field.name]),
          "aria-describedby": errors[field.name] ? `${id}-error` : undefined,
          onChange: (
            event: ChangeEvent<HTMLInputElement | HTMLTextAreaElement>
          ) => onChange({ ...value, [field.name]: event.target.value }),
        }
        return (
          <Field
            key={field.name}
            data-invalid={Boolean(errors[field.name]) || undefined}
          >
            <FieldLabel htmlFor={id}>{field.label} (optional)</FieldLabel>
            {field.name === "address" ? (
              <Textarea {...props} />
            ) : (
              <Input {...props} />
            )}
            {errors[field.name] ? (
              <FieldError id={`${id}-error`}>{errors[field.name]}</FieldError>
            ) : null}
          </Field>
        )
      })}
    </FieldSet>
  )
}
