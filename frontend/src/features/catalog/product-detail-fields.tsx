import { useState, type FormEvent, type KeyboardEvent } from "react"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { HugeiconsIcon } from "@hugeicons/react"
import {
  Add01Icon,
  Cancel01Icon,
  Folder01Icon,
  InformationCircleIcon,
  Note01Icon,
  Tag01Icon,
  Tick02Icon,
} from "@hugeicons/core-free-icons"
import { toast } from "sonner"

import { errorMessage } from "@/components/form-utils"
import { InlineField } from "@/components/inline-field"
import {
  NotAdded,
  RecordRow,
  STACKED_ROW_GRID,
} from "@/components/record-profile"
import { Button } from "@/components/ui/button"
import { FieldError } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Spinner } from "@/components/ui/spinner"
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
}: {
  product: Product
  canEdit: boolean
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
      icon={Tag01Icon}
      label="Brand"
      value={brandId}
      display={productBrandName(product)}
      // A brand typed before brands were managed reads until one is chosen.
      addLabel={productBrandName(product) || "Needs brand"}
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
}: {
  product: Product
  canEdit: boolean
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
      icon={Folder01Icon}
      label="Category"
      value={categoryId}
      display={product.category_name ?? undefined}
      addLabel="Add category"
      editor={{ kind: "select", options }}
      canEdit={canEdit}
      onSave={(value) => save({ category_id: value || null })}
      onRemove={categoryId ? () => save({ category_id: null }) : undefined}
    />
  )
}

/**
 * The Specifications rows (one per name, with Add specification) and the
 * Notes row, which shows while empty so a note can be added.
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
  const attributes = product.attributes
  function saveAttributes(next: CatalogAttribute[]) {
    return save({ attributes: next })
  }
  return (
    <>
      {attributes.map((attribute, index) => (
        <InlineField
          key={attribute.name}
          icon={InformationCircleIcon}
          label={attribute.name}
          value={attribute.value}
          addLabel="Add value"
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
          attributes={attributes}
          onSave={(added) => saveAttributes([...attributes, added])}
          onDone={() => setAdding(false)}
        />
      ) : canEdit && attributes.length < MAX_SPECIFICATIONS ? (
        <RecordRow icon={Add01Icon} label="Specification">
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
        <RecordRow icon={InformationCircleIcon} label="Details">
          <NotAdded>No specifications recorded.</NotAdded>
        </RecordRow>
      )}
      <InlineField
        icon={Note01Icon}
        label="Notes"
        value={product.notes}
        addLabel="Add notes"
        editor={{ kind: "multiline", maxLength: 2000 }}
        canEdit={canEdit}
        onSave={(value) => save({ notes: value.trim() })}
        onRemove={product.notes ? () => save({ notes: "" }) : undefined}
      />
    </>
  )
}

/** A new specification's name and value, saved together. */
function SpecificationAddRow({
  attributes,
  onSave,
  onDone,
}: {
  attributes: readonly CatalogAttribute[]
  onSave: (added: CatalogAttribute) => Promise<unknown>
  onDone: () => void
}) {
  const [name, setName] = useState("")
  const [value, setValue] = useState("")
  const [problem, setProblem] = useState<string | null>(null)
  const save = useMutation({
    mutationFn: (added: CatalogAttribute) => onSave(added),
    onSuccess: () => {
      toast.success("Specification saved.")
      onDone()
    },
  })
  const failure = problem ?? (save.error ? errorMessage(save.error) : null)

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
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
    save.mutate(added)
  }

  // Escape leaves the new row without closing the sheet around it.
  function onKeyDown(event: KeyboardEvent<HTMLFormElement>) {
    if (event.key !== "Escape") return
    event.preventDefault()
    event.stopPropagation()
    if (!save.isPending) onDone()
  }

  return (
    <div className={STACKED_ROW_GRID}>
      <dt className="flex min-w-0 items-center gap-2 text-foreground/70 @sm:h-9">
        <HugeiconsIcon
          icon={Add01Icon}
          aria-hidden="true"
          className="shrink-0"
        />
        <span className="truncate">New specification</span>
      </dt>
      <dd className="min-w-0">
        <form
          className="flex min-w-0 items-start gap-1"
          onSubmit={submit}
          onKeyDown={onKeyDown}
        >
          <div className="flex min-w-0 flex-1 flex-col gap-1">
            <div className="grid min-w-0 grid-cols-2 gap-1">
              <Input
                aria-label="Specification name"
                placeholder="Material"
                dir="auto"
                maxLength={200}
                value={name}
                disabled={save.isPending}
                autoFocus
                aria-invalid={failure ? true : undefined}
                onChange={(event) => setName(event.target.value)}
              />
              <Input
                aria-label="Specification value"
                placeholder="Aluminium"
                dir="auto"
                maxLength={200}
                value={value}
                disabled={save.isPending}
                aria-invalid={failure ? true : undefined}
                onChange={(event) => setValue(event.target.value)}
              />
            </div>
            {failure ? <FieldError>{failure}</FieldError> : null}
          </div>
          <Button
            type="submit"
            variant="ghost"
            size="icon"
            aria-label={save.isPending ? "Saving" : "Save specification"}
            disabled={save.isPending}
          >
            {save.isPending ? (
              <Spinner aria-hidden="true" />
            ) : (
              <HugeiconsIcon icon={Tick02Icon} aria-hidden="true" />
            )}
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            aria-label="Cancel"
            disabled={save.isPending}
            onClick={onDone}
          >
            <HugeiconsIcon icon={Cancel01Icon} aria-hidden="true" />
          </Button>
        </form>
      </dd>
    </div>
  )
}
