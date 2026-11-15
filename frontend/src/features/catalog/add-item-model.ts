import type { Product, Variant } from "@/lib/types"

export type NewItemKind = "device" | "accessory" | "service"

export type SavedItem = {
  variant: Variant
  product: Product
  /** False when the item saved but its selling price did not. */
  priceSaved: boolean
}

/** What one Add item starts from. A new `key` starts a fresh form. */
export type AddItemRequest = {
  key: number
  /** Fixes the product, e.g. Add item from a product row. */
  productId?: string
  /** Picks this edition of the fixed product, e.g. New item under an edition. */
  trimId?: string
  /** Starts a new product under this product's brand. */
  brand?: Product | null
  kind?: Exclude<NewItemKind, "service">
}

/** Sentinel for the trailing "Add new product" row in the product search. */
export const NEW_PRODUCT = "__new_product__"

export function productBrand(product: Product): string {
  return product.brand_name ?? product.brand
}

export function productLabel(product: Product): string {
  const brand = productBrand(product)
  return brand ? `${brand} · ${product.name}` : product.name
}

export function sameText(left: string, right: string): boolean {
  return left.trim().toLocaleLowerCase() === right.trim().toLocaleLowerCase()
}
