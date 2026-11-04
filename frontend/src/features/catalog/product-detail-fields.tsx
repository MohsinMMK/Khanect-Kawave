import { useId, useState, type FocusEvent, type KeyboardEvent } from "react"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { cn } from "cn"
import { toast } from "@/lib/toast"

import { errorMessage } from "@/components/form-utils"
import { InlineField } from "@/components/inline-field"
import {
  NotAdded,
  RecordRow,
  RECORD_ROW_INVALID_LABEL,
  RECORD_ROW_STACK,
} from "@/components/record-profile"
import { Button } from "@/components/ui/button"
import { FieldError, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { fetchBrands, fetchCatalogCategories, updateProduct } from "@/lib/api"
import { keys } from "@/lib/query-keys"
import type { CatalogAttribute, Product } from "@/lib/types"
import { useBusinessAction } from "@/lib/use-business-action"
import { useBusinessMutation as useMutation } from "@/lib/use-business-mutation"

import { attributeError } from "./catalog-attribute-validation"
import { productBrandName } from "./catalog-register-model"

/*
 * A product's brand, category, specifications and notes, each edited in
 * place like a customer's details. The product sheet and the item sheet
 * both show them, so a change in either saves the same product.
 */

const MAX_SPECIFICATIONS = 20

/** Saves one changed product field and refreshes the catalog. */
function useProductSave(product: Product) {
  const client = useQueryClient()
  const businessAction = useBusinessAction()
  return async (patch: Parameters<typeof updateProduct>[1]) => {
    await businessAction(() => updateProduct(product.id, patch))
    await client.invalidateQueries({ queryKey: keys.products })
  }
}

export function ProductBrandField({
  product,
  canEdit,
  half = false,
}: {
  product: Product
  canEdit: boolean
  half?: boolean
}) {
  const save = useProductSave(product)
  const brands = useQuery({
    queryKey: keys.brands,
    queryFn: fetchBrands,
    enabled: canEdit,
  })
  const brandId = product.brand_id ?? ""
  // An archived brand stays a choice while this product still uses it.
  const options = (brands.data ?? [])
    .filter((brand) => brand.is_active || brand.id === brandId)
    .map((brand) => ({ value: brand.id, label: brand.name }))
  return (
    <InlineField
      label="Brand"
      half={half}
      value={brandId}
      display={productBrandName(product)}
      // A brand typed before brands were managed reads until one is chosen.
      placeholder={productBrandName(product) || "Needs brand"}
      editor={{ kind: "select", options }}
      canEdit={canEdit}
      validate={(value) => (value ? undefined : "Choose a brand.")}
      onSave={(value) => save({ brand_id: value })}
    />
  )
}

export function ProductCategoryField({
  product,
  canEdit,
  half = false,
}: {
  product: Product
  canEdit: boolean
  half?: boolean
}) {
  const save = useProductSave(product)
  const categories = useQuery({
    queryKey: keys.catalogCategories,
    queryFn: fetchCatalogCategories,
    enabled: canEdit,
  })
  const categoryId = product.category_id ?? ""
  const options = (categories.data ?? [])
    .filter((category) => category.is_active || category.id === categoryId)
    .map((category) => ({ value: category.id, label: category.name }))
  return (
    <InlineField
      label="Category"
      half={half}
      value={categoryId}
      display={product.category_name ?? undefined}
      editor={{ kind: "select", options }}
      canEdit={canEdit}
      onSave={(value) => save({ category_id: value || null })}
      onRemove={categoryId ? () => save({ category_id: null }) : undefined}
    />
  )
}

/**
 * The Specifications rows (one per name, two to a line on a wide sheet,
 * with Add specification) and the Notes row, which shows while empty so a
 * note can be added.
 */
export function ProductSpecificationFields({
  product,
  canEdit,
}: {
  product: Product
  canEdit: boolean
}) {
  const save = useProductSave(product)
  const [adding, setAdding] = useState(false)
  // A new key gives the next specification a fresh, focused row.
  const [addRowKey, setAddRowKey] = useState(0)
  const attributes = product.attributes
  function saveAttributes(next: CatalogAttribute[]) {
    return save({ attributes: next })
  }
  return (
    <>
      {attributes.map((attribute, index) => (
        <InlineField
          key={attribute.name}
          label={attribute.name}
          half
          value={attribute.value}
          editor={{ kind: "text", maxLength: 200 }}
          canEdit={canEdit}
          validate={(value) =>
            value.trim() ? undefined : `Enter the ${attribute.name}.`
          }
          onSave={(value) =>
            saveAttributes(
              attributes.map((entry, entryIndex) =>
                entryIndex === index ? { ...entry, value: value.trim() } : entry
              )
            )
          }
          onRemove={() =>
            saveAttributes(
              attributes.filter((_, entryIndex) => entryIndex !== index)
            )
          }
        />
      ))}
      {adding ? (
        <SpecificationAddRow
          key={addRowKey}
          attributes={attributes}
          onSave={(added) => saveAttributes([...attributes, added])}
          onDone={() => setAdding(false)}
          onAddAnother={() => setAddRowKey((key) => key + 1)}
        />
      ) : canEdit && attributes.length < MAX_SPECIFICATIONS ? (
        <RecordRow label="Specification" half>
          <Button
            type="button"
            variant="inline-edit-start"
            size="inline-edit-start"
            onClick={() => setAdding(true)}
          >
            <span className="min-w-0 text-muted-foreground">
              Add specification
            </span>
          </Button>
        </RecordRow>
      ) : attributes.length ? null : (
        <RecordRow label="Details">
          <NotAdded>No specifications recorded.</NotAdded>
        </RecordRow>
      )}
      <InlineField
        label="Notes"
        value={product.notes}
        editor={{ kind: "multiline", maxLength: 2000 }}
        canEdit={canEdit}
        onSave={(value) => save({ notes: value.trim() })}
        onRemove={product.notes ? () => save({ notes: "" }) : undefined}
      />
    </>
  )
}

/**
 * A new specification's name and value, saved together. Enter saves and
 * opens the next row, so a shop can type a device's specifications in one
 * go; leaving the row saves and closes it.
 */
function SpecificationAddRow({
  attributes,
  onSave,
  onDone,
  onAddAnother,
}: {
  attributes: readonly CatalogAttribute[]
  onSave: (added: CatalogAttribute) => Promise<unknown>
  onDone: () => void
  onAddAnother: () => void
}) {
  const [name, setName] = useState("")
  const [value, setValue] = useState("")
  const [problem, setProblem] = useState<string | null>(null)
  const nameId = useId()
  const save = useMutation({
    mutationFn: ({ added }: { added: CatalogAttribute; another: boolean }) =>
      onSave(added),
    onSuccess: (_saved, { another }) => {
      toast.success("Specification saved.")
      if (another && attributes.length + 1 < MAX_SPECIFICATIONS) onAddAnother()
      else onDone()
    },
  })
  const failure = problem ?? (save.error ? errorMessage(save.error) : null)

  function submit(another = false) {
    if (save.isPending) return
    const added = { name: name.trim(), value: value.trim() }
    const issue = attributeError([...attributes, added])
    if (issue) {
      setProblem(
        added.name && added.value
          ? "This product already has that specification."
          : "Enter both a name and a value."
      )
      return
    }
    setProblem(null)
    save.mutate({ added, another })
  }

  // Like every record field: Enter or leaving the row keeps it, Escape (or
  // leaving it blank) drops it without closing the sheet around it.
  function onKeyDown(event: KeyboardEvent<HTMLElement>) {
    if (event.nativeEvent.isComposing) return
    if (event.key === "Enter") {
      event.preventDefault()
      submit(true)
      return
    }
    if (event.key !== "Escape") return
    event.preventDefault()
    event.stopPropagation()
    if (!save.isPending) onDone()
  }

  function onBlur(event: FocusEvent<HTMLElement>) {
    const next = event.relatedTarget
    if (next instanceof Node && event.currentTarget.contains(next)) return
    if (save.isPending) return
    if (!name.trim() && !value.trim()) onDone()
    else submit()
  }

  return (
    <div data-invalid={failure ? true : undefined} className={RECORD_ROW_STACK}>
      <dt className={cn("flex min-w-0", RECORD_ROW_INVALID_LABEL)}>
        <FieldLabel htmlFor={nameId}>New specification</FieldLabel>
      </dt>
      <dd
        className="flex min-w-0 flex-col gap-1"
        onKeyDown={onKeyDown}
        onBlur={onBlur}
      >
        <div className="grid min-w-0 grid-cols-2 gap-2">
          <Input
            id={nameId}
            aria-label="Specification name"
            placeholder="Material"
            dir="auto"
            maxLength={200}
            value={name}
            readOnly={save.isPending}
            autoFocus
            aria-invalid={failure ? true : undefined}
            onChange={(event) => {
              setName(event.target.value)
              setProblem(null)
            }}
          />
          <Input
            aria-label="Specification value"
            placeholder="Aluminium"
            dir="auto"
            maxLength={200}
            value={value}
            readOnly={save.isPending}
            aria-invalid={failure ? true : undefined}
            onChange={(event) => {
              setValue(event.target.value)
              setProblem(null)
            }}
          />
        </div>
        {failure ? (
          <FieldError>{failure}</FieldError>
        ) : save.isPending ? (
          <p role="status" className="text-xs text-muted-foreground">
            Saving…
          </p>
        ) : null}
      </dd>
    </div>
  )
}
