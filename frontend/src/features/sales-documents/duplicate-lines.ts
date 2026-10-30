/**
 * Words shared by Duplicate on invoices, quotes and orders. A device is sold
 * once, so device lines are never copied: staff scan new units.
 */

/** Shown when every line is a device, so the copy would be empty. */
export const DUPLICATE_ONLY_DEVICES =
  "Only device lines — a device is sold once"

/** “N device lines were left out — scan the devices again”, or null for none. */
export function omittedDevicesMessage(count: number): string | null {
  if (count <= 0) return null
  return count === 1
    ? "1 device line was left out — scan the devices again"
    : `${count} device lines were left out — scan the devices again`
}
