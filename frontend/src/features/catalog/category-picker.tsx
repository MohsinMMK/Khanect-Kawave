import { useState } from "react"
import { useQuery, useQueryClient } from "@tanstack/react-query"

import { AppSelect } from "@/components/app-select"
import { errorMessage } from "@/components/form-utils"
import { RecordFieldRow } from "@/components/record-profile"
import { Button } from "@/components/ui/button"
import { FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { RecordPanel } from "@/components/ui/record-panel"
import { createCatalogCategory, fetchCatalogCategories } from "@/lib/api"
import { keys } from "@/lib/query-keys"
import type { CatalogCategory } from "@/lib/types"
import { useBusinessAction } from "@/lib/use-business-action"

import { sameText } from "./add-item-model"

/**
 * The optional Category row of the catalog's add forms, with an inline New
 * category panel like the Brand row's New brand, so a laptop or power bank
 * can be filed under its own category without leaving the form.
 */
export function CategoryPicker({
  id,
  categoryId,
  onChange,
  canWrite,
  disabled = false,
}: {
  id: string
  categoryId: string
  onChange: (id: string, name: string) => void
  canWrite: boolean
  disabled?: boolean
}) {
  const businessAction = useBusinessAction()
  const client = useQueryClient()
  const categories = useQuery({
    queryKey: keys.catalogCategories,
    queryFn: fetchCatalogCategories,
  })
  const [creating, setCreating] = useState(false)
  const [name, setName] = useState("")
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const all = categories.data ?? []
  const active = all.filter(
    (category) => category.is_active || category.id === categoryId
  )

  function close() {
    setCreating(false)
    setName("")
    setError(null)
  }

  async function saveCategory() {
    const trimmed = name.trim()
    if (!canWrite || !trimmed || pending) return
    // A name already in the list is chosen instead of added twice.
    const existing = active.find((category) => sameText(category.name, trimmed))
    if (existing) {
      onChange(existing.id, existing.name)
      close()
      return
    }
    setError(null)
    setPending(true)
    try {
      const created = await businessAction(() =>
        createCatalogCategory({ name: trimmed })
      )
      client.setQueryData<CatalogCategory[]>(
        keys.catalogCategories,
        (current) => (current ? [...current, created] : current)
      )
      void client.invalidateQueries({ queryKey: keys.catalogCategories })
      onChange(created.id, created.name)
      close()
    } catch (cause) {
      setError(errorMessage(cause))
    } finally {
      setPending(false)
    }
  }

  return (
    <RecordFieldRow label="Category" htmlFor={id}>
      <AppSelect
        id={id}
        value={categoryId}
        onChange={(next) =>
          onChange(
            next,
            all.find((category) => category.id === next)?.name ?? ""
          )
        }
        placeholder="No category"
        clearLabel="No category"
        disabled={disabled}
        options={active.map((category) => ({
          value: category.id,
          label: category.name,
        }))}
      />
      {canWrite ? (
        creating ? (
          <RecordPanel padding="sm" spacing="compact" className="flex flex-col">
            <FieldLabel htmlFor={`${id}-new`}>New category name</FieldLabel>
            <Input
              id={`${id}-new`}
              value={name}
              maxLength={200}
              // Opened by New category: typing goes straight to the name.
              autoFocus
              autoComplete="off"
              dir="auto"
              placeholder="Laptops"
              onChange={(event) => setName(event.target.value)}
              onKeyDown={(event) => {
                // Inside the sheet's form: Enter adds the category instead of
                // submitting the item.
                if (event.key !== "Enter" || event.nativeEvent.isComposing)
                  return
                event.preventDefault()
                void saveCategory()
              }}
            />
            {error ? (
              <p role="alert" className="text-sm text-destructive">
                {error}
              </p>
            ) : null}
            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                disabled={!name.trim() || pending}
                onClick={() => void saveCategory()}
              >
                {pending ? "Creating…" : "Create category"}
              </Button>
              <Button type="button" variant="outline" onClick={close}>
                Cancel
              </Button>
            </div>
          </RecordPanel>
        ) : (
          <Button
            type="button"
            variant="outline"
            className="self-start"
            disabled={disabled}
            onClick={() => setCreating(true)}
          >
            New category
          </Button>
        )
      ) : null}
    </RecordFieldRow>
  )
}
