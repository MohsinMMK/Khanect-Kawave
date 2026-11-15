/**
 * Storage sizes for device items. Staff choose from the usual sizes instead
 * of typing them; the value is the size's text ("256 GB", "1 TB"). Item names
 * put the color first and the sizes last, the way a label reads: "Black ·
 * 12/256 GB" (owner decision, 12 Nov 2026); item codes stay "IP16-256-BLC".
 * Names saved before then put the size first ("256 GB · Black") and are still
 * read. An older item with another size (say "6 GB") keeps it as one more
 * choice, so editing it never loses its value.
 */

type StorageUnit = "GB" | "TB"

type StorageSize = { amount: string; unit: StorageUnit }

const STANDARD_STORAGE_SIZES: readonly string[] = [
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

/**
 * Memory (RAM) sizes for device items. With a storage size the item name
 * reads "12 GB + 256 GB · Black", memory first, as phone and laptop makers
 * list it; alone it reads "16 GB RAM".
 */
const STANDARD_MEMORY_SIZES: readonly string[] = [
  "2 GB",
  "3 GB",
  "4 GB",
  "6 GB",
  "8 GB",
  "12 GB",
  "16 GB",
  "18 GB",
  "24 GB",
  "32 GB",
  "36 GB",
  "48 GB",
  "64 GB",
  "96 GB",
  "128 GB",
]

const MEMORY_STORAGE_NAME =
  /^(\d+(?:\.\d+)?)\s*GB\s*\+\s*(\d+(?:\.\d+)?)\s*(GB|TB)\s*[·-]?\s*(.*)$/i
const MEMORY_ONLY_NAME = /^(\d+(?:\.\d+)?)\s*GB\s+RAM\s*[·-]?\s*(.*)$/i

/** The memory choices, smallest first, plus `current` when it is another size. */
export function memoryOptions(
  current = ""
): { value: string; label: string }[] {
  const values = [...STANDARD_MEMORY_SIZES]
  const parsed = parseStorage(current)
  if (parsed?.unit === "GB") {
    const text = storageText(parsed)
    if (!values.includes(text)) values.push(text)
  }
  return values
    .sort((left, right) => Number.parseFloat(left) - Number.parseFloat(right))
    .map((value) => ({ value, label: value }))
}

/**
 * The size part of a device item's name, short as a label prints it:
 * "12/256 GB" (memory/storage), "16 GB/1 TB", "256 GB" or "16 GB RAM".
 */
export function capacityText(memory: string, storage: string): string {
  const ram = parseStorage(memory)
  const size = parseStorage(storage)
  if (ram && size)
    return size.unit === "GB"
      ? `${ram.amount}/${size.amount} GB`
      : `${storageText(ram)}/${storageText(size)}`
  if (ram) return `${storageText(ram)} RAM`
  return size ? storageText(size) : ""
}

/** A device item's name: its color, then its sizes ("Black · 12/256 GB"). */
export function deviceItemName(
  color: string,
  memory: string,
  storage: string
): string {
  return [color.trim(), capacityText(memory, storage)]
    .filter(Boolean)
    .join(" · ")
}

const SHORT_BOTH =
  /^(\d+(?:\.\d+)?)(?:\s*GB)?\s*\/\s*(\d+(?:\.\d+)?)\s*(GB|TB)$/i
const LONG_BOTH = /^(\d+(?:\.\d+)?)\s*GB\s*\+\s*(\d+(?:\.\d+)?)\s*(GB|TB)$/i
const RAM_ONLY = /^(\d+(?:\.\d+)?)\s*GB\s+RAM$/i

/** One size part ("12/256 GB", "12 GB + 256 GB", "256 GB", "16 GB RAM"). */
function parseCapacity(
  text: string
): { memory: string; storage: string } | null {
  const both = SHORT_BOTH.exec(text) ?? LONG_BOTH.exec(text)
  if (both && Number(both[1]) > 0 && Number(both[2]) > 0) {
    const unit = both[3].toUpperCase() === "TB" ? "TB" : "GB"
    return { memory: `${both[1]} GB`, storage: `${both[2]} ${unit}` }
  }
  const ram = RAM_ONLY.exec(text)
  if (ram && Number(ram[1]) > 0) return { memory: `${ram[1]} GB`, storage: "" }
  const size = parseStorage(text)
  return size ? { memory: "", storage: storageText(size) } : null
}

/**
 * A device item name → its memory, storage and the rest (the color), from
 * the current form ("Black · 12/256 GB") or the older size-first one ("12 GB
 * + 256 GB · Black", "256 GB · Black", "16 GB RAM"); null when the name has
 * no size.
 */
export function splitCapacityName(
  name: string
): { memory: string; storage: string; rest: string } | null {
  const parts = name
    .trim()
    .split("·")
    .map((part) => part.trim())
  const last = parseCapacity(parts.at(-1) ?? "")
  if (last) return { ...last, rest: parts.slice(0, -1).join(" · ") }
  const first = parts.length > 1 ? parseCapacity(parts[0]) : null
  if (first) return { ...first, rest: parts.slice(1).join(" · ") }
  const both = MEMORY_STORAGE_NAME.exec(name.trim())
  if (both && Number(both[1]) > 0 && Number(both[2]) > 0) {
    const unit = both[3].toUpperCase() === "TB" ? "TB" : "GB"
    return {
      memory: `${both[1]} GB`,
      storage: `${both[2]} ${unit}`,
      rest: both[4].trim(),
    }
  }
  const memoryOnly = MEMORY_ONLY_NAME.exec(name.trim())
  if (memoryOnly && Number(memoryOnly[1]) > 0) {
    return {
      memory: `${memoryOnly[1]} GB`,
      storage: "",
      rest: memoryOnly[2].trim(),
    }
  }
  const storageOnly = splitStorageName(name)
  return storageOnly ? { memory: "", ...storageOnly } : null
}
