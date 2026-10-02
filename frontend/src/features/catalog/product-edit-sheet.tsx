import { useBusinessMutation as useMutation } from "@/lib/use-business-mutation"
import { useState } from "react"
import { toast } from "sonner"

import { AppSelect } from "@/components/app-select"
import { FormSheet } from "@/components/form-sheet"
import { errorMessage } from "@/components/form-utils"
import { Button } from "@/components/ui/button"
import {
  Field,
  FieldDescription,
  FieldGroup,
  FieldLabel,
} from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { updateProduct } from "@/lib/api"
import type { CatalogAttribute, Product } from "@/lib/types"

import { attributeError } from "./catalog-attribute-validation"
import { ProductAttributesEditor } from "./product-attributes-editor"
import { BrandPicker } from "./brand-picker"

export function ProductEditSheet({
  product,
  categoryOptions,
  onOpenChange,
  onUpdated,
  canWrite,
}: {
  product: Product | null
  categoryOptions: { value: string; label: string }[]
  onOpenChange: (open: boolean) => void
  onUpdated: () => Promise<void>
  canWrite: boolean
}) {
  const [name, setName] = useState(product?.name ?? "")
  const [brand, setBrand] = useState(
    product?.brand_name ?? product?.brand ?? ""
  )
  const [brandId, setBrandId] = useState(product?.brand_id ?? null)
  const [categoryId, setCategoryId] = useState(product?.category_id ?? "")
  const [notes, setNotes] = useState(product?.notes ?? "")
  const [attributes, setAttributes] = useState<CatalogAttribute[]>(
    () => product?.attributes.map((attribute) => ({ ...attribute })) ?? []
  )
  const [error, setError] = useState<string | null>(null)

  const update = useMutation({
    mutationFn: () => {
      if (!product) throw new Error("Product unavailable")
      if (!brandId) throw new Error("Choose a brand before saving this model.")
      return updateProduct(product.id, {
        name: name.trim(),
        ...(brandId !== (product.brand_id ?? null) ||
        brand !== (product.brand_name ?? product.brand)
          ? brandId
            ? { brand_id: brandId }
            : brand.trim()
              ? { brand: brand.trim() }
              : { brand_id: null }
          : {}),
        category_id: categoryId || null,
        notes: notes.trim(),
        attributes: attributes.map((attribute) => ({
          name: attribute.name.trim(),
          value: attribute.value.trim(),
        })),
      })
    },
    onSuccess: async () => {
      toast.success("Product updated")
      await onUpdated()
      onOpenChange(false)
    },
    onError: (cause) => setError(errorMessage(cause)),
  })

  const dirty = Boolean(
    product &&
    (name !== product.name ||
      brand !== (product.brand_name ?? product.brand) ||
      brandId !== (product.brand_id ?? null) ||
      categoryId !== (product.category_id ?? "") ||
      notes !== product.notes ||
      JSON.stringify(attributes) !== JSON.stringify(product.attributes))
  )
  const invalidAttributes = attributeError(attributes)
  const formId = `edit-product-${product?.id ?? "none"}`

  return (
    <FormSheet
      motion="layered"
      open={Boolean(product)}
      onOpenChange={onOpenChange}
      title={product ? `Edit ${product.name}` : "Edit product"}
      size="lg"
      contentSizing="content"
      desktopContentSizing="fill"
      mobileClosePlacement="header"
      dirty={dirty}
      pending={update.isPending}
      footer={(requestClose) => (
        <div className="flex gap-2">
          <Button
            type="button"
            variant="outline"
            className="flex-1"
            onClick={requestClose}
            disabled={update.isPending}
          >
            Back
          </Button>
          <Button
            type="submit"
            form={formId}
            className="flex-1"
            disabled={
              !dirty ||
              !name.trim() ||
              !brandId ||
              Boolean(invalidAttributes) ||
              update.isPending
            }
          >
            Save changes
          </Button>
        </div>
      )}
      form={{
        id: formId,
        onSubmit: (event) => {
          event.preventDefault()
          if (
            dirty &&
            brandId &&
            !update.isPending &&
            name.trim() &&
            !invalidAttributes
          ) {
            setError(null)
            update.mutate()
          }
        },
      }}
    >
      <FieldGroup>
        <Field>
          <FieldLabel htmlFor="edit-product-name">Name</FieldLabel>
          <Input
            id="edit-product-name"
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
        </Field>
        <BrandPicker
          id="edit-product-brand"
          brandId={brandId}
          brandName={brand}
          canWrite={canWrite}
          requiredBrand
          onChange={(id, name) => {
            setBrandId(id)
            setBrand(name)
          }}
        />
        <Field>
          <FieldLabel htmlFor="edit-product-category">Category</FieldLabel>
          <AppSelect
            id="edit-product-category"
            value={categoryId}
            onChange={setCategoryId}
            placeholder="No category"
            options={categoryOptions}
          />
          <FieldDescription>
            Clear the selection to remove the category.
          </FieldDescription>
          {categoryId ? (
            <Button
              type="button"
              variant="link"
              size="text-link"
              className="self-start"
              onClick={() => setCategoryId("")}
            >
              Remove category
            </Button>
          ) : null}
        </Field>
        <ProductAttributesEditor
          value={attributes}
          onChange={setAttributes}
          suggestions={
            /phone|mobile|iphone/i.test(
              `${product?.name} ${categoryOptions.find((category) => category.value === categoryId)?.label}`
            )
              ? ["Display", "Chipset", "Camera", "Connector"]
              : ["Material", "Connector", "Compatibility"]
          }
        />
        <Field>
          <FieldLabel htmlFor="edit-product-notes">Notes</FieldLabel>
          <Textarea
            id="edit-product-notes"
            value={notes}
            onChange={(event) => setNotes(event.target.value)}
          />
        </Field>
        {error ? (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        ) : null}
      </FieldGroup>
    </FormSheet>
  )
}
