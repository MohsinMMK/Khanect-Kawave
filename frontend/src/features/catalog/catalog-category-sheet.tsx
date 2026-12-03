import { useState } from "react"
import { Folder01Icon } from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import { toast } from "@/lib/toast"

import { errorMessage } from "@/components/form-utils"
import { RecordAddSheet } from "@/components/record-add-sheet"
import {
  RecordFieldRow,
  RecordFieldSection,
  RecordSections,
} from "@/components/record-profile"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { FieldError } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { createCatalogCategory, updateCatalogCategory } from "@/lib/api"
import type { CatalogCategory, CategoryColour } from "@/lib/types"
import { useIsRestaurant } from "@/lib/settings-query"
import { useBusinessMutation as useMutation } from "@/lib/use-business-mutation"
import {
  MENU_SECTION_COLOURS,
  MENU_SECTION_COLOUR_NAMES,
  MENU_SECTION_ICONS,
  menuSectionIcon,
} from "./menu-sections"

const NONE = "none"

/**
 * Add category as a record sheet, like Add brand: Name, then the optional
 * Colour and Icon a café’s menu section shows in Sell (owner decision D5;
 * other shops do not see them),
 * Save category in the footer band, and the name's error only after the
 * first save. With `category` the same sheet edits it. Categories have no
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
  const savedColour = category?.colour ?? null
  const savedIcon = category?.icon ?? null
  const [name, setName] = useState(savedName)
  const [colour, setColour] = useState<CategoryColour | null>(savedColour)
  const [icon, setIcon] = useState<string | null>(savedIcon)
  // Only a café shows menu sections, so only it picks a colour and icon.
  const restaurant = useIsRestaurant()
  const unchanged =
    name.trim() === savedName && colour === savedColour && icon === savedIcon
  const [submitted, setSubmitted] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const nameProblem =
    submitted && !name.trim() ? "Enter the category name." : null
  const create = useMutation({
    mutationFn: () =>
      category
        ? updateCatalogCategory(category.id, {
            name: name.trim(),
            colour,
            icon,
          })
        : createCatalogCategory({ name: name.trim(), colour, icon }),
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
    setColour(savedColour)
    setIcon(savedIcon)
    setSubmitted(false)
    setError(null)
  }

  return (
    <RecordAddSheet
      open={open}
      onOpenChange={onOpenChange}
      title={category ? "Edit category" : "Add category"}
      icon={Folder01Icon}
      dirty={!unchanged}
      pending={create.isPending}
      onDiscard={reset}
      form={{
        noValidate: true,
        onSubmit: (event) => {
          event.preventDefault()
          setSubmitted(true)
          setError(null)
          if (category && unchanged) onOpenChange(false)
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
            label="Name"
            htmlFor="catalog-category-name"
            invalid={Boolean(nameProblem)}
          >
            <Input
              id="catalog-category-name"
              value={name}
              autoComplete="off"
              dir="auto"
              placeholder={
                restaurant ? "Hot Drinks or Desserts" : "Phones or Chargers"
              }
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
          {restaurant ? (
            <>
              <RecordFieldRow label="Colour" htmlFor="catalog-category-colour">
                <Select
                  value={colour ?? NONE}
                  onValueChange={(next) =>
                    setColour(next === NONE ? null : (next as CategoryColour))
                  }
                  items={[
                    { value: NONE, label: "None" },
                    ...MENU_SECTION_COLOURS.map((value) => ({
                      value,
                      label: MENU_SECTION_COLOUR_NAMES[value],
                    })),
                  ]}
                  disabled={create.isPending}
                >
                  <SelectTrigger
                    id="catalog-category-colour"
                    className="w-full"
                  >
                    {colour ? (
                      <Badge
                        variant={colour}
                        size="swatch"
                        aria-hidden="true"
                      />
                    ) : null}
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent align="start" alignItemWithTrigger={false}>
                    <SelectItem value={NONE}>None</SelectItem>
                    {MENU_SECTION_COLOURS.map((value) => (
                      <SelectItem key={value} value={value}>
                        <Badge
                          variant={value}
                          size="swatch"
                          aria-hidden="true"
                        />
                        {MENU_SECTION_COLOUR_NAMES[value]}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </RecordFieldRow>
              <RecordFieldRow label="Icon" htmlFor="catalog-category-icon">
                <Select
                  value={icon ?? NONE}
                  onValueChange={(next) => setIcon(next === NONE ? null : next)}
                  items={[
                    { value: NONE, label: "None" },
                    ...MENU_SECTION_ICONS.map((entry) => ({
                      value: entry.name,
                      label: entry.label,
                    })),
                  ]}
                  disabled={create.isPending}
                >
                  <SelectTrigger id="catalog-category-icon" className="w-full">
                    {icon ? (
                      <HugeiconsIcon
                        icon={menuSectionIcon(icon)}
                        aria-hidden="true"
                      />
                    ) : null}
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent align="start" alignItemWithTrigger={false}>
                    <SelectItem value={NONE}>None</SelectItem>
                    {MENU_SECTION_ICONS.map((entry) => (
                      <SelectItem key={entry.name} value={entry.name}>
                        <HugeiconsIcon icon={entry.icon} aria-hidden="true" />
                        {entry.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </RecordFieldRow>
            </>
          ) : null}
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
