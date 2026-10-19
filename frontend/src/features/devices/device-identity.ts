import type { DeviceView } from "@/lib/types"

/** A device's catalog name and item code, read from the device row. */
export type CatalogIdentity = { name: string; context: string }

export function catalogIdentity(
  device: Pick<
    DeviceView,
    "product_name" | "product_brand" | "variant_name" | "sku"
  >
): CatalogIdentity {
  const itemName = [device.product_name, device.variant_name]
    .filter((part, index, parts) => part && parts.indexOf(part) === index)
    .join(" ")
  const brand = device.product_brand.trim()
  return {
    name:
      brand &&
      !itemName.toLocaleLowerCase().startsWith(brand.toLocaleLowerCase())
        ? `${brand} ${itemName}`
        : itemName,
    context: device.sku,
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
