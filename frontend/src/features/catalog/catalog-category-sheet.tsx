import { useState } from "react"
import { Folder01Icon } from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import { toast } from "sonner"

import { FormSheet } from "@/components/form-sheet"
import { errorMessage } from "@/components/form-utils"
import {
  RecordFieldRow,
  RecordFieldSection,
  RecordSections,
} from "@/components/record-profile"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Avatar, AvatarFallback } from "@/components/ui/avatar"
import { Button } from "@/components/ui/button"
import { FieldError } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { createCatalogCategory } from "@/lib/api"
import type { CatalogCategory } from "@/lib/types"
import { useBusinessMutation as useMutation } from "@/lib/use-business-mutation"

/**
 * Add category as a record sheet, like Add brand: one Name row, Save
 * category in the footer band, and the name's error only after the first
 * save. Categories have no profile, so a saved one closes the sheet.
 */
export function CatalogCategorySheet({
  open,
  onOpenChange,
  onCreated,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  onCreated: (category: CatalogCategory) => Promise<void>
}) {
  const [name, setName] = useState("")
  const [submitted, setSubmitted] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const nameProblem =
    submitted && !name.trim() ? "Enter the category name." : null
  const create = useMutation({
    mutationFn: () => createCatalogCategory({ name: name.trim() }),
    onSuccess: async (category) => {
      toast.success("Category saved.")
      await onCreated(category)
      reset()
      onOpenChange(false)
    },
    onError: (reason) => setError(errorMessage(reason)),
  })

  function reset() {
    setName("")
    setSubmitted(false)
    setError(null)
  }

  return (
    <FormSheet
      open={open}
      onOpenChange={onOpenChange}
      title="Add category"
      headerLayout="record"
      titleLeading={
        <Avatar>
          <AvatarFallback>
            <HugeiconsIcon icon={Folder01Icon} aria-hidden="true" />
          </AvatarFallback>
        </Avatar>
      }
      size="profile"
      contentSizing="fill"
      mobileDrawerSize="tall"
      mobileClosePlacement="header"
      footerDensity="band"
      dirty={Boolean(name.trim())}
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
    </FormSheet>
  )
}
