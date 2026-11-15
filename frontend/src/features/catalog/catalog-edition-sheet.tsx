import { useState } from "react"
import { Layers01Icon } from "@hugeicons/core-free-icons"
import { toast } from "@/lib/toast"

import { errorMessage } from "@/components/form-utils"
import { RecordAddSheet } from "@/components/record-add-sheet"
import {
  RecordFieldRow,
  RecordFieldSection,
  RecordRow,
  RecordSections,
} from "@/components/record-profile"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { FieldError } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { apiRequest } from "@/lib/http"
import type { ProductTrim } from "@/lib/types"
import { useBusinessMutation as useMutation } from "@/lib/use-business-mutation"

/** `POST /api/products/{id}/trims`: a new edition of a model. */
function createProductTrim(productId: string, body: { name: string }) {
  return apiRequest<ProductTrim>(
    "POST",
    `/api/products/${encodeURIComponent(productId)}/trims`,
    { body }
  )
}

/**
 * Add edition, from New edition under a model in the Catalog tree: one
 * Name row and Save edition in the footer band, like Add category. An
 * edition names a version of the model ("Pro", "Max"); its items are then
 * added under it. A saved edition closes the sheet.
 */
export function CatalogEditionSheet({
  open,
  onOpenChange,
  model,
  onSaved,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** The model the edition belongs to. */
  model: { id: string; name: string } | null
  onSaved: (trim: ProductTrim) => Promise<void>
}) {
  const [name, setName] = useState("")
  const [submitted, setSubmitted] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const nameProblem =
    submitted && !name.trim() ? "Enter the edition name." : null
  const create = useMutation({
    mutationFn: () => {
      if (!model) throw new Error("Choose a model first.")
      return createProductTrim(model.id, { name: name.trim() })
    },
    // The save state comes only from the create call: once the edition is
    // saved the sheet closes, and a failed catalog refresh afterwards is
    // its own message, never "not saved" on a saved edition.
    onSuccess: (saved) => {
      toast.success("Edition saved.")
      reset()
      onOpenChange(false)
      onSaved(saved).catch(() => {
        toast.warning("The catalog didn’t refresh. Reload to see the edition.")
      })
    },
    onError: (reason) => setError(errorMessage(reason)),
  })

  function reset() {
    setName("")
    setSubmitted(false)
    setError(null)
  }

  return (
    <RecordAddSheet
      open={open}
      onOpenChange={onOpenChange}
      title="Add edition"
      icon={Layers01Icon}
      dirty={name.trim() !== ""}
      pending={create.isPending}
      onDiscard={reset}
      form={{
        noValidate: true,
        onSubmit: (event) => {
          event.preventDefault()
          setSubmitted(true)
          setError(null)
          if (name.trim() && !create.isPending) create.mutate()
        },
      }}
      footer={
        <Button type="submit" disabled={create.isPending || !model}>
          {create.isPending ? "Saving…" : "Save edition"}
        </Button>
      }
    >
      <RecordSections>
        <RecordFieldSection title="Edition">
          <RecordRow label="Model">
            <span className="min-w-0 truncate" dir="auto">
              {model?.name ?? ""}
            </span>
          </RecordRow>
          <RecordFieldRow
            label="Name"
            htmlFor="catalog-edition-name"
            invalid={Boolean(nameProblem)}
          >
            <Input
              id="catalog-edition-name"
              value={name}
              autoComplete="off"
              dir="auto"
              placeholder="Pro, Max or Ultra"
              disabled={create.isPending}
              aria-invalid={nameProblem ? true : undefined}
              aria-describedby={
                nameProblem ? "catalog-edition-name-error" : undefined
              }
              onChange={(event) => setName(event.target.value)}
            />
            {nameProblem ? (
              <FieldError id="catalog-edition-name-error">
                {nameProblem}
              </FieldError>
            ) : null}
          </RecordFieldRow>
        </RecordFieldSection>
        {error ? (
          <Alert variant="destructive">
            <AlertTitle>Not saved</AlertTitle>
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        ) : null}
      </RecordSections>
    </RecordAddSheet>
  )
}
