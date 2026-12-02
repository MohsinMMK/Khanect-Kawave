/**
 * Scale labels: an EAN-13 printed by a weighing scale that carries the item's
 * code and either the weight or the price. Read per browser, like the scanner
 * ending key, because the scale sits next to one till.
 *
 * Layout: [prefix][item code][value][check digit], 13 digits in all.
 */
export const SCALE_LABEL_STORAGE_KEY = "khanect.scale-label.v1"

export type ScaleLabelValue = "weight" | "price"

export type ScaleLabelConfig = {
  enabled: boolean
  /**
   * The in-store number range the label starts with: "2", "20" to "29",
   * "02" or "04". Codes outside these ranges are real product barcodes.
   */
  prefix: string
  codeDigits: 4 | 5 | 6
  value: ScaleLabelValue
  /** Decimals in a weight value: 3 reads 01250 as 1.250 (kg). */
  weightDecimals: 2 | 3
}

export const SCALE_LABEL_CODE_DIGITS = [4, 5, 6] as const
export const SCALE_LABEL_WEIGHT_DECIMALS = [2, 3] as const

export const DEFAULT_SCALE_LABEL_CONFIG: ScaleLabelConfig = {
  enabled: false,
  prefix: "2",
  codeDigits: 6,
  value: "weight",
  weightDecimals: 3,
}

/** GS1 keeps these EAN-13 ranges for a shop's own labels, such as scales. */
export function isScaleLabelPrefix(value: string) {
  return /^(2\d?|02|04)$/.test(value)
}

function isConfig(value: unknown): value is ScaleLabelConfig {
  if (value === null || typeof value !== "object") return false
  const config = value as Record<string, unknown>
  return (
    typeof config.enabled === "boolean" &&
    typeof config.prefix === "string" &&
    isScaleLabelPrefix(config.prefix) &&
    SCALE_LABEL_CODE_DIGITS.some((digits) => digits === config.codeDigits) &&
    (config.value === "weight" || config.value === "price") &&
    SCALE_LABEL_WEIGHT_DECIMALS.some(
      (decimals) => decimals === config.weightDecimals
    )
  )
}

export function readScaleLabelConfig(): ScaleLabelConfig {
  try {
    const stored = window.localStorage.getItem(SCALE_LABEL_STORAGE_KEY)
    if (!stored) return DEFAULT_SCALE_LABEL_CONFIG
    const parsed: unknown = JSON.parse(stored)
    if (isConfig(parsed)) {
      return {
        enabled: parsed.enabled,
        prefix: parsed.prefix,
        codeDigits: parsed.codeDigits,
        value: parsed.value,
        weightDecimals: parsed.weightDecimals,
      }
    }
  } catch {
    // Unavailable or malformed storage must not block scanning.
  }
  return DEFAULT_SCALE_LABEL_CONFIG
}

/** False when this browser can't keep the choice. */
export function writeScaleLabelConfig(config: ScaleLabelConfig): boolean {
  try {
    window.localStorage.setItem(SCALE_LABEL_STORAGE_KEY, JSON.stringify(config))
    return true
  } catch {
    return false
  }
}

/** GS1 check digit over the first 12 digits of an EAN-13. */
export function ean13CheckDigit(first12: string) {
  let sum = 0
  for (let index = 0; index < 12; index += 1) {
    sum += Number(first12[index]) * (index % 2 === 0 ? 1 : 3)
  }
  return (10 - (sum % 10)) % 10
}

export function isValidEan13(code: string) {
  return /^\d{13}$/.test(code) && ean13CheckDigit(code) === Number(code[12])
}

export type ScaleLabel = {
  /** The item code as printed, leading zeros kept. */
  itemCode: string
  kind: ScaleLabelValue
  /** A decimal string: kilograms (or the item's unit) or the line price. */
  amount: string
}

function decimalOf(digits: string, decimals: number) {
  const padded = digits.padStart(decimals + 1, "0")
  const whole = padded
    .slice(0, padded.length - decimals)
    .replace(/^0+(?=\d)/, "")
  return decimals === 0 ? whole : `${whole}.${padded.slice(-decimals)}`
}

/**
 * Reads a scale label, or null when the code isn't one under this config.
 * `moneyDecimals` is the shop currency's minor units, which a price uses.
 */
export function parseScaleLabel(
  code: string,
  config: ScaleLabelConfig,
  moneyDecimals: number
): ScaleLabel | null {
  const label = code.trim()
  if (!config.enabled || !isScaleLabelPrefix(config.prefix)) return null
  if (!isValidEan13(label) || !label.startsWith(config.prefix)) return null
  const codeStart = config.prefix.length
  const valueStart = codeStart + config.codeDigits
  const valueDigits = label.slice(valueStart, 12)
  if (valueDigits.length < 3) return null
  const itemCode = label.slice(codeStart, valueStart)
  const decimals =
    config.value === "weight" ? config.weightDecimals : moneyDecimals
  const amount = decimalOf(valueDigits, decimals)
  if (/^[0.]+$/.test(amount)) return null
  return { itemCode, kind: config.value, amount }
}

/** The codes to try as an item's barcode: as printed, then without zeros. */
export function scaleLabelItemCodes(itemCode: string) {
  const short = itemCode.replace(/^0+(?=\d)/, "")
  return short === itemCode ? [itemCode] : [itemCode, short]
}
