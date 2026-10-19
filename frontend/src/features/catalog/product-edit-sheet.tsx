import { useBusinessMutation as useMutation } from "@/lib/use-business-mutation"
import { useState } from "react"
import { toast } from "sonner"

import { HugeiconsIcon } from "@hugeicons/react"
import {
  Folder01Icon,
  Note01Icon,
  PencilEdit02Icon,
  TextIcon,
} from "@hugeicons/core-free-icons"

import { AppSelect } from "@/components/app-select"
import { FormSheet } from "@/components/form-sheet"
import { errorMessage } from "@/components/form-utils"
import { IconTile } from "@/components/icon-tile"
import {
  RecordFieldRow,
  RecordFieldSection,
  RecordSections,
} from "@/components/record-profile"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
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
      toast.success("Product saved.")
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

  const canSave =
    dirty && Boolean(name.trim()) && Boolean(brandId) && !invalidAttributes

  return (
    <FormSheet
      motion="layered"
      open={Boolean(product)}
      onOpenChange={onOpenChange}
      title={product ? `Edit ${product.name}` : "Edit product"}
      headerLayout="record"
      titleLeading={
        <IconTile size="sm" className="size-8">
          <HugeiconsIcon
            icon={PencilEdit02Icon}
            aria-hidden="true"
            className="size-5"
          />
        </IconTile>
      }
      size="profile"
      contentSizing="fill"
      mobileDrawerSize="tall"
      mobileClosePlacement="header"
      footerDensity="band"
      dirty={dirty}
      pending={update.isPending}
      form={{
        noValidate: true,
        onSubmit: (event) => {
          event.preventDefault()
          if (canSave && !update.isPending) {
            setError(null)
            update.mutate()
          }
        },
      }}
      footer={
        <Button type="submit" disabled={!canSave || update.isPending}>
          {update.isPending ? "Saving…" : "Save changes"}
        </Button>
      }
    >
      <RecordSections>
        <RecordFieldSection title="Product">
          <RecordFieldRow
            icon={TextIcon}
            label="Name"
            htmlFor="edit-product-name"
          >
            <Input
              id="edit-product-name"
              value={name}
              autoComplete="off"
              onChange={(event) => setName(event.target.value)}
            />
          </RecordFieldRow>
          <BrandPicker
            id="edit-product-brand"
            layout="row"
            brandId={brandId}
            brandName={brand}
            canWrite={canWrite}
            requiredBrand
            onChange={(id, name) => {
              setBrandId(id)
              setBrand(name)
            }}
          />
          <RecordFieldRow
            icon={Folder01Icon}
            label="Category"
            htmlFor="edit-product-category"
          >
            <AppSelect
              id="edit-product-category"
              value={categoryId}
              onChange={setCategoryId}
              placeholder="No category"
              options={categoryOptions}
            />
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
          </RecordFieldRow>
          <RecordFieldRow
            icon={Note01Icon}
            label="Notes"
            htmlFor="edit-product-notes"
          >
            <Textarea
              id="edit-product-notes"
              value={notes}
              onChange={(event) => setNotes(event.target.value)}
            />
          </RecordFieldRow>
        </RecordFieldSection>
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
