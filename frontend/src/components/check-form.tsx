import { useState } from "react"
import { useForm } from "@tanstack/react-form"

import { Button } from "@/components/ui/button"
import {
  Field,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
} from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { SectionTitle } from "@/components/workspace-heading"

type CheckFormValues = {
  sku: string
  name: string
}

type SubmittedPreview = CheckFormValues & {
  persisted: false
}

function requiredTrimmed(value: string, label: string) {
  if (!value.trim()) {
    return `${label} is required`
  }
  return undefined
}

function toFieldErrors(errors: unknown[]) {
  return errors.map((error) =>
    typeof error === "string" ? { message: error } : undefined
  )
}

export function CheckForm() {
  const [lastSubmit, setLastSubmit] = useState<SubmittedPreview | null>(null)

  const form = useForm({
    defaultValues: {
      sku: "",
      name: "",
    } satisfies CheckFormValues,
    onSubmit: async ({ value }) => {
      setLastSubmit({
        sku: value.sku.trim(),
        name: value.name.trim(),
        persisted: false,
      })
    },
  })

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
          void form.handleSubmit()
        }}
      >
        <FieldGroup>
          <form.Field
            name="sku"
            validators={{
              onChange: ({ value }) => requiredTrimmed(value, "Item code"),
              onSubmit: ({ value }) => {
                const required = requiredTrimmed(value, "Item code")
                if (required) {
                  return required
                }
                if (/\s/.test(value.trim())) {
                  return "Item code cannot contain spaces"
                }
                return undefined
              },
            }}
          >
            {(field) => {
              const invalid = field.state.meta.errors.length > 0
              return (
                <Field data-invalid={invalid || undefined}>
                  <FieldLabel htmlFor={field.name}>Item code</FieldLabel>
                  <Input
                    id={field.name}
                    name={field.name}
                    value={field.state.value}
                    aria-invalid={invalid}
                    autoComplete="off"
                    onBlur={field.handleBlur}
                    onChange={(event) => field.handleChange(event.target.value)}
                  />
                  <FieldDescription>
                    Demo identifier only. Not a product record.
                  </FieldDescription>
                  <FieldError errors={toFieldErrors(field.state.meta.errors)} />
                </Field>
              )
            }}
          </form.Field>
          <form.Field
            name="name"
            validators={{
              onChange: ({ value }) => requiredTrimmed(value, "Name"),
              onSubmit: ({ value }) => {
                const required = requiredTrimmed(value, "Name")
                if (required) {
                  return required
                }
                if (value.trim().length < 2) {
                  return "Name must be at least 2 characters"
                }
                return undefined
              },
            }}
          >
            {(field) => {
              const invalid = field.state.meta.errors.length > 0
              return (
                <Field data-invalid={invalid || undefined}>
                  <FieldLabel htmlFor={field.name}>Name</FieldLabel>
                  <Input
                    id={field.name}
                    name={field.name}
                    value={field.state.value}
                    aria-invalid={invalid}
                    autoComplete="off"
                    onBlur={field.handleBlur}
                    onChange={(event) => field.handleChange(event.target.value)}
                  />
                  <FieldError errors={toFieldErrors(field.state.meta.errors)} />
                </Field>
              )
            }}
          </form.Field>
          <Button type="submit">Validate locally</Button>
        </FieldGroup>
      </form>
      {lastSubmit ? (
        <p role="status" className="max-w-prose text-sm">
          Checked {lastSubmit.sku} / {lastSubmit.name}. persisted=
          {String(lastSubmit.persisted)}. Not saved.
        </p>
      ) : null}
    </section>
  )
}
