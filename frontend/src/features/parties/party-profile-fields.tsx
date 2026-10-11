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
  disabled = false,
}: {
  idPrefix: string
  value: PartyCommercialProfile
  onChange: (value: PartyCommercialProfile) => void
  entityType?: PartyEntityType
  disabled?: boolean
}) {
  const errors = partyProfileErrors(value)
  return (
    <FieldSet density="form">
      <FieldLegend variant="label">
        {entityType === "company"
          ? "Company details (optional)"
          : entityType === "person"
            ? "Additional details (optional)"
            : "Other details (optional)"}
      </FieldLegend>
      <FieldDescription>
        Details as they are now. Saved invoices and sent quotes keep the details
        they had then.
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
          const help =
            field.name === "contact_email"
              ? "Named contact’s email. The main email and delivery settings stay unchanged."
              : field.name === "contact_role"
                ? "Job title only; this does not grant app access."
                : undefined
          const props = {
            disabled,
            id,
            value: value[field.name],
            "aria-invalid": Boolean(errors[field.name]),
            "aria-describedby":
              [
                help ? `${id}-help` : undefined,
                errors[field.name] ? `${id}-error` : undefined,
              ]
                .filter(Boolean)
                .join(" ") || undefined,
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
                <Input
                  {...props}
                  type={field.name === "contact_email" ? "email" : "text"}
                />
              )}
              {help ? (
                <FieldDescription id={`${id}-help`}>{help}</FieldDescription>
              ) : null}
              {errors[field.name] ? (
                <FieldError id={`${id}-error`}>{errors[field.name]}</FieldError>
              ) : null}
            </Field>
          )
        })}
    </FieldSet>
  )
}
