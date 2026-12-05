import { useQueryClient } from "@tanstack/react-query"

import { errorMessage } from "@/components/form-utils"
import {
  createBrand,
  createCatalogCategory,
  fetchBrands,
  updateCatalogCategory,
  updateProduct,
} from "@/lib/api"
import {
  changeCustomProperty,
  createCustomProperty,
  fetchCustomProperties,
} from "@/lib/custom-properties"
import { newIdempotencyKey } from "@/lib/idempotency"
import { keys } from "@/lib/query-keys"
import { toast } from "@/lib/toast"
import type { Brand, CatalogCategory } from "@/lib/types"
import { useBusinessAction } from "@/lib/use-business-action"

/** Names match whatever their case: "Hot coffee" is "Hot Coffee". */
export const sameName = (left: string, right: string) =>
  left.localeCompare(right, undefined, { sensitivity: "accent" }) === 0

/** What became of a new brand or tag. */
export type QuickAddResult = "added" | "exists" | "failed"

/** A tag's outcome when the shop's Tags field cannot take choices. */
export type TagResult = QuickAddResult | "wrong-type"

/**
 * The catalog saves behind Sell's section tabs and Home's Sell "+" (owner
 * direction, 5 Dec 2026), each refreshing the till's lists: add, rename and
 * fill a section, add a brand, and add a tag.
 *
 * Tags are a multi-select field on items (a custom property, no migration),
 * made the first time a tag is added and named `tagsName`; a tag is one of
 * its choices. A shop that already has a "Tags" field of another type keeps
 * it, and the tag is not added.
 */
export function useSectionSaves() {
  const client = useQueryClient()
  const businessAction = useBusinessAction()
  const refresh = () => {
    void client.invalidateQueries({ queryKey: keys.catalogCategories })
    void client.invalidateQueries({ queryKey: keys.products })
    void client.invalidateQueries({ queryKey: keys.sellVariants })
  }
  return {
    async add(
      name: string,
      failed = "The section was not added."
    ): Promise<string | null> {
      try {
        const created = await businessAction(() =>
          createCatalogCategory({ name })
        )
        client.setQueryData<CatalogCategory[]>(
          keys.catalogCategories,
          (current) => (current ? [...current, created] : current)
        )
        refresh()
        return created.id
      } catch (error) {
        toast.error(errorMessage(error, failed))
        return null
      }
    },
    async rename(id: string, name: string) {
      try {
        await businessAction(() => updateCatalogCategory(id, { name }))
        refresh()
      } catch (error) {
        toast.error(errorMessage(error, "The new name was not saved."))
      }
    },
    async moveProduct(productId: string, sectionId: string) {
      try {
        await businessAction(() =>
          updateProduct(productId, { category_id: sectionId })
        )
        void client.invalidateQueries({ queryKey: keys.variants })
        refresh()
        return true
      } catch (error) {
        toast.error(errorMessage(error, "The item was not moved."))
        return false
      }
    },
    /** Adds a brand unless one of that name is there, active or not. */
    async addBrand(name: string, failed: string): Promise<QuickAddResult> {
      try {
        const brands = await client.fetchQuery({
          queryKey: keys.brands,
          queryFn: fetchBrands,
          staleTime: 0,
        })
        if (brands.some((brand) => sameName(brand.name, name))) return "exists"
        const created = await businessAction(() => createBrand({ name }))
        client.setQueryData<Brand[]>(keys.brands, (current) =>
          current ? [...current, created] : current
        )
        void client.invalidateQueries({ queryKey: keys.brands })
        return "added"
      } catch (error) {
        toast.error(errorMessage(error, failed))
        return "failed"
      }
    },
    /** Adds a choice to the items' Tags field, making the field if needed. */
    async addTag(
      label: string,
      tagsName: string,
      failed: string
    ): Promise<TagResult> {
      try {
        const { properties } = await fetchCustomProperties(
          "catalog_product",
          []
        )
        const named = properties.filter(
          (property) =>
            sameName(property.name, tagsName) || sameName(property.name, "Tags")
        )
        // A multi-select of that name wins over another field sharing it.
        const field =
          named.find((property) => property.property_type === "multi_select") ??
          named[0]
        if (field && field.property_type !== "multi_select") return "wrong-type"
        if (field?.options.some((option) => sameName(option.label, label)))
          return "exists"
        await businessAction(() =>
          field
            ? changeCustomProperty(field.id, {
                expected_version: field.version,
                name: field.name,
                options: [
                  ...field.options.map((option) => ({
                    id: option.id,
                    label: option.label,
                  })),
                  { label },
                ],
              })
            : createCustomProperty({
                record_kind: "catalog_product",
                name: tagsName,
                property_type: "multi_select",
                options: [{ label }],
                idempotency_key: newIdempotencyKey("custom-property"),
              })
        )
        void client.invalidateQueries({ queryKey: keys.allCustomProperties })
        return "added"
      } catch (error) {
        toast.error(errorMessage(error, failed))
        return "failed"
      }
    },
  }
}
