/**
 * Storage sizes for device items. Staff choose from the usual sizes instead
 * of typing them; the value keeps the item-name format the catalog already
 * stores ("256 GB", "1 TB"), so item names stay "256 GB · Black" and item
 * codes "IP16-256-BLC". An older item with another size (say "6 GB") keeps
 * it as one more choice, so editing it never loses its value.
 */

export type StorageUnit = "GB" | "TB"

export type StorageSize = { amount: string; unit: StorageUnit }

export const STANDARD_STORAGE_SIZES: readonly string[] = [
  "8 GB",
  "16 GB",
  "32 GB",
  "64 GB",
  "128 GB",
  "256 GB",
  "512 GB",
  "1 TB",
  "2 TB",
  "4 TB",
]

const STORAGE_TEXT = /^(\d+(?:\.\d+)?)\s*(GB|TB)$/i
const STORAGE_NAME = /^(\d+(?:\.\d+)?)\s*(GB|TB)\s*[·-]?\s*(.*)$/i

/** "256 GB", "256gb" or "1 tb" → its amount and unit; anything else → null. */
export function parseStorage(value: string): StorageSize | null {
  const match = STORAGE_TEXT.exec(value.trim())
  if (!match || Number(match[1]) <= 0) return null
  return {
    amount: match[1],
    unit: match[2].toUpperCase() === "TB" ? "TB" : "GB",
  }
}

/** The stored text for a size: "256 GB". */
export function storageText(size: StorageSize): string {
  return `${size.amount} ${size.unit}`
}

/**
 * An item name that starts with a size ("256 GB · Black") → that size and
 * the rest ("Black"); null when the name has no size first.
 */
export function splitStorageName(
  name: string
): { storage: string; rest: string } | null {
  const match = STORAGE_NAME.exec(name.trim())
  if (!match || Number(match[1]) <= 0) return null
  const unit = match[2].toUpperCase() === "TB" ? "TB" : "GB"
  return { storage: `${match[1]} ${unit}`, rest: match[3].trim() }
}

function gigabytes(size: StorageSize): number {
  return Number(size.amount) * (size.unit === "TB" ? 1024 : 1)
}

/**
 * The size choices, smallest first: the usual sizes plus `current` when an
 * existing item has a size outside them.
 */
export function storageOptions(
  current = ""
): { value: string; label: string }[] {
  const values = [...STANDARD_STORAGE_SIZES]
  const parsed = parseStorage(current)
  if (parsed) {
    const text = storageText(parsed)
    if (!values.includes(text)) values.push(text)
  }
  return values
    .map((value) => ({ value, size: parseStorage(value) }))
    .filter(
      (entry): entry is { value: string; size: StorageSize } =>
        entry.size !== null
    )
    .sort((left, right) => gigabytes(left.size) - gigabytes(right.size))
    .map(({ value }) => ({ value, label: value }))
}
