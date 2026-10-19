import { useState } from "react"
import { Folder01Icon } from "@hugeicons/core-free-icons"
import { toast } from "sonner"

import { errorMessage } from "@/components/form-utils"
import { RecordAddSheet } from "@/components/record-add-sheet"
import {
  RecordFieldRow,
  RecordFieldSection,
  RecordSections,
} from "@/components/record-profile"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { FieldError } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { createCatalogCategory, updateCatalogCategory } from "@/lib/api"
import type { CatalogCategory } from "@/lib/types"
import { useBusinessMutation as useMutation } from "@/lib/use-business-mutation"

/**
 * Add category as a record sheet, like Add brand: one Name row, Save
 * category in the footer band, and the name's error only after the first
 * save. With `category` the same sheet renames it. Categories have no
 * profile, so a saved one closes the sheet.
 */
export function CatalogCategorySheet({
  open,
  onOpenChange,
  category,
  onSaved,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** The category to rename; a new one when left out. */
  category?: CatalogCategory
  onSaved: (category: CatalogCategory) => Promise<void>
}) {
  const savedName = category?.name ?? ""
  const [name, setName] = useState(savedName)
  const [submitted, setSubmitted] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const nameProblem =
    submitted && !name.trim() ? "Enter the category name." : null
  const create = useMutation({
    mutationFn: () =>
      category
        ? updateCatalogCategory(category.id, { name: name.trim() })
        : createCatalogCategory({ name: name.trim() }),
    onSuccess: async (saved) => {
      toast.success("Category saved.")
      await onSaved(saved)
      reset()
      onOpenChange(false)
    },
    onError: (reason) => setError(errorMessage(reason)),
  })

  function reset() {
    setName(savedName)
    setSubmitted(false)
    setError(null)
  }

  return (
    <RecordAddSheet
      open={open}
      onOpenChange={onOpenChange}
      title={category ? "Rename category" : "Add category"}
      icon={Folder01Icon}
      dirty={name.trim() !== savedName}
      pending={create.isPending}
      onDiscard={reset}
      form={{
        noValidate: true,
        onSubmit: (event) => {
          event.preventDefault()
          setSubmitted(true)
          setError(null)
          if (category && name.trim() === savedName) onOpenChange(false)
          else if (name.trim() && !create.isPending) create.mutate()
        },
      }}
      footer={
        <Button type="submit" disabled={create.isPending}>
          {create.isPending ? "Saving…" : "Save category"}
        </Button>
      }
    >
      <RecordSections>
        <RecordFieldSection title="Category">
          <RecordFieldRow
            icon={Folder01Icon}
            label="Name"
            htmlFor="catalog-category-name"
            invalid={Boolean(nameProblem)}
          >
            <Input
              id="catalog-category-name"
              value={name}
              autoComplete="off"
              dir="auto"
              placeholder="Phones, Cases or Chargers"
              disabled={create.isPending}
              aria-invalid={nameProblem ? true : undefined}
              aria-describedby={
                nameProblem ? "catalog-category-name-error" : undefined
              }
              onChange={(event) => setName(event.target.value)}
            />
            {nameProblem ? (
              <FieldError id="catalog-category-name-error">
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
