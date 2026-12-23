import { useQueryClient } from "@tanstack/react-query"
import { useMemo } from "react"

import type { DatabaseOption } from "@/components/database/database-model"
import {
  deleteProductTrim,
  fetchItemPricing,
  reorderCatalogCategories,
  replaceItemPricing,
  updateBrand,
  updateCatalogCategory,
  updateProduct,
  updateProductTrim,
  updateService,
  updateVariant,
} from "@/lib/api"
import { moneyPositive, parseStaffMoney } from "@/lib/money"
import { keys } from "@/lib/query-keys"
import { businessQueryKey } from "@/lib/session-runtime"
import type { Brand, CatalogCategory } from "@/lib/types"
import { useBusinessAction } from "@/lib/use-business-action"

import { itemSaveError, shopPriceRule } from "./catalog-utils"

/*
 * How the catalog registers change records in place (DESIGN.md "Database
 * views"), as Customers do: names, codes, prices and a model's brand and
 * category save from their cells, for people who may change the catalog,
 * on active records only. Status still changes on the record (archiving
 * asks first), and stock and tracking only show.
 */

export type CatalogEditing = {
  /** May change the catalog (`catalog_write`). */
  canWrite: boolean
  /** May set an item's cost price: the owner. */
  canSetCost: boolean
  /** May set selling prices: the owner or accountant with `catalog_write`. */
  canPrice: boolean
  /** The shop's active brands, for a model's Brand cell and board. */
  brandOptions: readonly DatabaseOption[]
  /** The shop's categories, for a model's Category cell and board. */
  categoryOptions: readonly DatabaseOption[]
  item: (
    id: string,
    patch: Parameters<typeof updateVariant>[1]
  ) => Promise<unknown>
  /** Sets the base selling price and keeps the item's group prices. */
  price: (
    kind: "variant" | "service",
    id: string,
    value: string
  ) => Promise<unknown>
  product: (
    id: string,
    patch: Parameters<typeof updateProduct>[1]
  ) => Promise<unknown>
  /** Renames an edition of a product. */
  edition: (
    productId: string,
    trimId: string,
    patch: { name: string }
  ) => Promise<unknown>
  brand: (id: string, patch: { name: string }) => Promise<unknown>
  service: (
    id: string,
    patch: Parameters<typeof updateService>[1]
  ) => Promise<unknown>
  category: (
    id: string,
    patch: Parameters<typeof updateCatalogCategory>[1]
  ) => Promise<unknown>
  /** Saves the menu order: every category id once, first to last. */
  categoryOrder: (ids: string[]) => Promise<unknown>
}

/** Read-only: what a register shows to people who may not change it. */
export const CATALOG_READ_ONLY: CatalogEditing = {
  canWrite: false,
  canSetCost: false,
  canPrice: false,
  brandOptions: [],
  categoryOptions: [],
  item: async () => undefined,
  price: async () => undefined,
  product: async () => undefined,
  edition: async () => undefined,
  brand: async () => undefined,
  service: async () => undefined,
  category: async () => undefined,
  categoryOrder: async () => undefined,
}

/** A cell's value, refused when it is blank. */
export function requiredText(value: string, problem: string) {
  const text = value.trim()
  if (!text) throw new Error(problem)
  return text
}

/** An empty price means "set at the sale"; else a shop amount above zero. */
export function priceProblem(value: string): string | null {
  if (!value.trim()) return null
  const amount = parseStaffMoney(value)
  return amount && moneyPositive(amount)
    ? null
    : `Enter a selling price above zero, ${shopPriceRule()}.`
}

/** An empty cost clears it; otherwise a shop amount above zero. */
export function costProblem(value: string): string | null {
  if (!value.trim()) return null
  const amount = parseStaffMoney(value)
  return amount && moneyPositive(amount)
    ? null
    : `Enter a cost above zero, ${shopPriceRule()}.`
}

/** Matches the backend barcode rule: 1–80 characters, no control characters. */
export function barcodeProblem(value: string): string | null {
  if (value.length > 80) return "A barcode can have at most 80 characters."
  // oxlint-disable-next-line no-control-regex -- control characters are exactly what the rule rejects
  if (/[\u0000-\u001f\u007f]/.test(value))
    return "This barcode has characters a scanner can’t send. Scan it again."
  return null
}

/** A typed amount as the API takes it, or null for blank. */
export function amountOrNull(value: string): string | null {
  return value.trim() ? parseStaffMoney(value) : null
}

/** A product's editions, as its sheet, Add item and the item form read them. */
export function productTrimsKey(productId: string) {
  return businessQueryKey(["catalog", "trims", productId])
}

/**
 * Renames or removes an edition, then refreshes what names it: the
 * product's editions, the catalog tree and lists, and the till's items.
 */
export function useEditionSaves() {
  const client = useQueryClient()
  const businessAction = useBusinessAction()
  return useMemo(() => {
    const refresh = async (productId: string) => {
      try {
        await Promise.all(
          [
            productTrimsKey(productId),
            keys.products,
            keys.variants,
            keys.sellVariants,
          ].map((queryKey) => client.invalidateQueries({ queryKey }))
        )
      } catch {
        // The save succeeded; the next refetch catches up.
      }
    }
    return {
      rename: async (
        productId: string,
        trimId: string,
        patch: { name: string }
      ) => {
        await businessAction(() => updateProductTrim(productId, trimId, patch))
        await refresh(productId)
      },
      remove: async (productId: string, trimId: string) => {
        await businessAction(() => deleteProductTrim(productId, trimId))
        await refresh(productId)
      },
    }
  }, [client, businessAction])
}

/** Active brands by name, for a picker. */
export function catalogBrandChoices(
  brands: readonly Brand[] | undefined
): DatabaseOption[] {
  return (brands ?? [])
    .filter((brand) => brand.is_active)
    .map((brand) => ({ value: brand.id, label: brand.name }))
}

export function catalogCategoryChoices(
  categories: readonly CatalogCategory[] | undefined
): DatabaseOption[] {
  return (categories ?? []).map((category) => ({
    value: category.id,
    label: category.name,
  }))
}

/**
 * The registers' saves. Each refreshes what shows the record: the catalog
 * lists and tree (under `keys.products`), and the till's own copies of
 * items and services.
 */
export function useCatalogEditing(access: {
  canWrite: boolean
  canSetCost: boolean
  canPrice: boolean
  brands: readonly Brand[] | undefined
  categories: readonly CatalogCategory[] | undefined
}): CatalogEditing {
  const client = useQueryClient()
  const businessAction = useBusinessAction()
  const { rename: edition } = useEditionSaves()
  const { canWrite, canSetCost, canPrice, brands, categories } = access
  return useMemo(() => {
    const refresh = async (...queryKeys: readonly (readonly unknown[])[]) => {
      try {
        // A lookup on another record may show this record's name.
        await Promise.all(
          [...queryKeys, keys.allCustomProperties].map((queryKey) =>
            client.invalidateQueries({ queryKey })
          )
        )
      } catch {
        // The save succeeded; the next refetch catches up.
      }
    }
    return {
      canWrite,
      canSetCost: canWrite && canSetCost,
      canPrice: canWrite && canPrice,
      brandOptions: catalogBrandChoices(brands),
      categoryOptions: catalogCategoryChoices(categories),
      item: async (id, patch) => {
        try {
          await businessAction(() => updateVariant(id, patch))
        } catch (error) {
          throw itemSaveError(error)
        }
        await refresh(keys.variants, keys.sellVariants, keys.products)
      },
      price: async (kind, id, value) => {
        const problem = priceProblem(value)
        if (problem) throw new Error(problem)
        const saved = await businessAction(async () => {
          // Only the base price changes; the group prices stay as they are.
          const current = await fetchItemPricing(kind, id)
          return replaceItemPricing(kind, id, {
            base_selling_price: amountOrNull(value),
            group_prices: current.group_prices.map((price) => ({
              price_group_id: price.price_group_id,
              selling_price: price.selling_price,
            })),
          })
        })
        client.setQueryData(keys.itemPricing(kind, id), saved)
        await refresh(
          ...(kind === "variant"
            ? [keys.variants, keys.sellVariants, keys.products]
            : [keys.services, keys.sellServices])
        )
      },
      product: async (id, patch) => {
        await businessAction(() => updateProduct(id, patch))
        await refresh(keys.products, keys.variants, keys.sellVariants)
      },
      edition,
      brand: async (id, patch) => {
        await businessAction(() => updateBrand(id, patch))
        await refresh(keys.brands, keys.products, keys.sellVariants)
      },
      service: async (id, patch) => {
        await businessAction(() => updateService(id, patch))
        await refresh(keys.services, keys.sellServices)
      },
      category: async (id, patch) => {
        await businessAction(() => updateCatalogCategory(id, patch))
        await refresh(keys.catalogCategories, keys.products, keys.sellVariants)
      },
      categoryOrder: async (ids) => {
        await businessAction(() => reorderCatalogCategories(ids))
        await refresh(keys.catalogCategories, keys.sellVariants)
      },
    } satisfies CatalogEditing
  }, [
    client,
    businessAction,
    edition,
    canWrite,
    canSetCost,
    canPrice,
    brands,
    categories,
  ])
}
