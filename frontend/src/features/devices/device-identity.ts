import type { DeviceView, Product, Variant } from "@/lib/types"

/** A device's catalog name and item code ("Unknown item" when missing). */
export type CatalogIdentity = { name: string; context: string }

export function catalogIdentity(
  device: Pick<DeviceView, "variant_id">,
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

/**
 * A device's address: the register with its sheet open, which becomes the
 * full page when the viewer chose Full page.
 */
export function deviceHref(deviceId: string): string {
  return `/devices?device=${encodeURIComponent(deviceId)}`
}

/** Whether a device has a one-tap action to show (books roles only). */
export function hasDeviceActions(device: DeviceView): boolean {
  return device.status === "return_hold"
}
