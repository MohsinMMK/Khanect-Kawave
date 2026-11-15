/**
 * Suggested item codes for new items: readable, uppercase A–Z, 0–9 and
 * dashes, at most 15 characters. The shop barcode is a separate short number
 * (`nextShopBarcode`), so the item code never has to fit under the bars.
 */

const MAX_SUGGESTED_LENGTH = 15

function words(value: string): string[] {
  return value
    .normalize("NFKD")
    .replace(/[^A-Za-z0-9]+/g, " ")
    .trim()
    .split(" ")
    .filter(Boolean)
}

/**
 * "iPhone 15 Pro Max" → "IP15PM": numbers and letter-number words stay whole,
 * the first word keeps `leadLetters` letters and the rest keep one.
 */
function modelPart(value: string, leadLetters = 2): string {
  return words(value)
    .map((word, index) =>
      /\d/.test(word)
        ? word.toUpperCase()
        : word.slice(0, index === 0 ? leadLetters : 1).toUpperCase()
    )
    .join("")
}

/** "Black" → "BLC", "Blue" → "BLU": first letter, consonants, then vowels. */
function colorPart(value: string): string {
  const letters = words(value).join("").toUpperCase()
  if (!letters) return ""
  const rest = letters.slice(1)
  const consonants = rest.replace(/[AEIOU]/g, "")
  const vowels = rest.replace(/[^AEIOU]/g, "")
  return `${letters[0]}${consonants}${vowels}`.slice(0, 3)
}

/** "256" GB → "256", "1" TB → "1T". */
function storagePart(storage: string, unit: string): string {
  const amount = storage.trim().replace(/[^0-9]/g, "")
  if (!amount) return ""
  return unit === "TB" ? `${amount}T` : amount
}

function brandPart(value: string): string {
  return words(value).join("").slice(0, 3).toUpperCase()
}

export function suggestItemCode({
  brand,
  product,
  edition = "",
  name = "",
  memory = "",
  storage = "",
  storageUnit = "GB",
  color = "",
}: {
  brand: string
  product: string
  edition?: string
  /** The item name, used when it has no color or storage. */
  name?: string
  /** Memory (RAM) in GB, before the storage: "12" → "12-256". */
  memory?: string
  storage?: string
  storageUnit?: string
  color?: string
}): string {
  const options = [
    storagePart(memory, "GB"),
    storagePart(storage, storageUnit),
    colorPart(color),
  ].filter(Boolean)
  const tail = options.length > 0 ? options : [modelPart(name)].filter(Boolean)
  const fullModel = `${modelPart(product)}${modelPart(edition, 1)}`
  // A model code already names the brand; accessories keep it for context.
  const head = fullModel && options.length > 0 ? [] : [brandPart(brand)]
  const fixedLength = [...head, ...tail].join("-").length
  const modelBudget = Math.max(
    4,
    MAX_SUGGESTED_LENGTH - fixedLength - (fixedLength > 0 ? 1 : 0)
  )
  const model = fullModel.slice(0, modelBudget)
  return [...head, model, ...tail]
    .filter(Boolean)
    .join("-")
    .slice(0, MAX_SUGGESTED_LENGTH)
    .replace(/-+$/, "")
}

/**
 * Appends -2, -3 … until the code is free. Codes compare without case, as
 * item codes and barcodes do everywhere a staff member types them.
 */
export function uniqueItemCode(code: string, taken: Iterable<string>): string {
  if (!code) return code
  const used = new Set(Array.from(taken, (value) => value.toLocaleLowerCase()))
  if (!used.has(code.toLocaleLowerCase())) return code
  for (let suffix = 2; suffix < 1000; suffix += 1) {
    const candidate = `${code}-${suffix}`
    if (!used.has(candidate.toLocaleLowerCase())) return candidate
  }
  return code
}

/** The first shop barcode and the digit count every shop barcode keeps. */
const FIRST_SHOP_BARCODE = 100001
const SHOP_BARCODE_PATTERN = /^\d{6,7}$/

/**
 * The next shop barcode: a 6-digit number one above the highest shop number
 * in use, from 100001. Code 128 packs two digits per bar group, so it scans on
 * every saved roll down to 32 mm wide. Box barcodes of other lengths are
 * ignored; a number already taken in any form is skipped. The database
 * refuses a duplicate if two people save at once.
 */
export function nextShopBarcode(taken: Iterable<string>): string {
  const used = new Set(taken)
  let highest = FIRST_SHOP_BARCODE - 1
  for (const value of used) {
    if (!SHOP_BARCODE_PATTERN.test(value)) continue
    const number = Number(value)
    if (number > highest) highest = number
  }
  let next = highest + 1
  while (used.has(String(next))) next += 1
  return String(next)
}
