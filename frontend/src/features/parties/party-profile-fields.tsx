import type { ChangeEvent } from "react"
import type { PartyEntityType } from "@/lib/types"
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
  entityType = "unknown",
}: {
  idPrefix: string
  value: PartyCommercialProfile
  onChange: (value: PartyCommercialProfile) => void
  entityType?: PartyEntityType
}) {
  const errors = partyProfileErrors(value)
  return (
    <FieldSet density="form">
      <FieldLegend variant="label">
        {entityType === "company"
          ? "Company details (optional)"
          : entityType === "person"
            ? "Additional details (optional)"
            : "Business identity (optional)"}
      </FieldLegend>
      <FieldDescription>
        Current profile for future documents. Issued documents keep the details
        recorded at issue.
      </FieldDescription>
      {partyProfileFields
        .filter(
          (field) =>
            entityType !== "person" ||
            field.name === "address" ||
            value[field.name] !== ""
        )
        .map((field) => {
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
              <FieldLabel htmlFor={id}>
                {entityType === "company" && field.name === "contact_name"
                  ? "Contact person"
                  : field.label}{" "}
                (optional)
              </FieldLabel>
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
