import type { DeviceView, Product, Variant } from "@/lib/types"

/** A device's catalog name and item code ("Unknown item" when missing). */
export type CatalogIdentity = { name: string; context: string }

export function catalogIdentity(
  device: DeviceView,
  variantsById: Map<string, Variant>,
  productsById: Map<string, Product>
): CatalogIdentity {
  const variant = variantsById.get(device.variant_id)
  const product = variant ? productsById.get(variant.product_id) : undefined
  if (!variant || !product) {
    return {
      name: "Unknown item",
      context: "",
    }
  }
  const itemName = [product.name, variant.name]
    .filter((part, index, parts) => part && parts.indexOf(part) === index)
    .join(" ")
  const brand = product.brand.trim()
  return {
    name:
      brand &&
      !itemName.toLocaleLowerCase().startsWith(brand.toLocaleLowerCase())
        ? `${brand} ${itemName}`
        : itemName,
    context: variant.sku,
  }
}
