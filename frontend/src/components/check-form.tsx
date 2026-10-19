import { useState } from "react"

import { Button } from "@/components/ui/button"
import {
  Field,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
} from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { requiredTrimmed, toFieldErrors } from "@/components/form-utils"
import { SectionTitle } from "@/components/workspace-heading"

type CheckFormValues = {
  sku: string
  name: string
}

type SubmittedPreview = CheckFormValues & {
  persisted: false
}

type CheckFormErrors = Partial<Record<keyof CheckFormValues, string>>

const FIELD_LABELS: Record<keyof CheckFormValues, string> = {
  sku: "Item code",
  name: "Name",
}

/** The check run while typing: only that the field is filled. */
function changeError(field: keyof CheckFormValues, value: string) {
  return requiredTrimmed(value, FIELD_LABELS[field])
}

/** The full check run on submit. */
function submitError(field: keyof CheckFormValues, value: string) {
  const required = changeError(field, value)
  if (required) {
    return required
  }
  if (field === "sku" && /\s/.test(value.trim())) {
    return "Item code cannot contain spaces"
  }
  if (field === "name" && value.trim().length < 2) {
    return "Name must be at least 2 characters"
  }
  return undefined
}

export function CheckForm() {
  const [lastSubmit, setLastSubmit] = useState<SubmittedPreview | null>(null)

  const [values, setValues] = useState<CheckFormValues>({ sku: "", name: "" })
  const [errors, setErrors] = useState<CheckFormErrors>({})

  function change(field: keyof CheckFormValues, value: string) {
    setValues((current) => ({ ...current, [field]: value }))
    setErrors((current) => ({ ...current, [field]: changeError(field, value) }))
  }

  function submit() {
    const nextErrors: CheckFormErrors = {
      sku: submitError("sku", values.sku),
      name: submitError("name", values.name),
    }
    setErrors(nextErrors)
    if (nextErrors.sku || nextErrors.name) {
      return
    }
    setLastSubmit({
      sku: values.sku.trim(),
      name: values.name.trim(),
      persisted: false,
    })
  }

  return (
    <section
      aria-labelledby="form-demo-heading"
      className="flex flex-col gap-3"
    >
      <div className="max-w-prose">
        <SectionTitle id="form-demo-heading">Validation example</SectionTitle>
        <p className="mt-1 text-sm text-foreground/80">
          Submit stays in this browser session. Nothing is written to the API or
          a database.
        </p>
      </div>
      <form
        className="max-w-md"
        onSubmit={(event) => {
          event.preventDefault()
          event.stopPropagation()
          submit()
        }}
      >
        <FieldGroup>
          <Field data-invalid={errors.sku ? true : undefined}>
            <FieldLabel htmlFor="sku">Item code</FieldLabel>
            <Input
              id="sku"
              name="sku"
              value={values.sku}
              aria-invalid={Boolean(errors.sku)}
              autoComplete="off"
              onChange={(event) => change("sku", event.target.value)}
            />
            <FieldDescription>
              Demo identifier only. Not a product record.
            </FieldDescription>
            <FieldError
              errors={toFieldErrors(errors.sku ? [errors.sku] : [])}
            />
          </Field>
          <Field data-invalid={errors.name ? true : undefined}>
            <FieldLabel htmlFor="name">Name</FieldLabel>
            <Input
              id="name"
              name="name"
              value={values.name}
              aria-invalid={Boolean(errors.name)}
              autoComplete="off"
              onChange={(event) => change("name", event.target.value)}
            />
            <FieldError
              errors={toFieldErrors(errors.name ? [errors.name] : [])}
            />
          </Field>
          <Button type="submit">Validate locally</Button>
        </FieldGroup>
      </form>
      {lastSubmit ? (
        <p role="status" className="max-w-prose text-sm">
          Checked {lastSubmit.sku} / {lastSubmit.name}. The values are valid;
          nothing was saved.
        </p>
      ) : null}
    </section>
  )
}
