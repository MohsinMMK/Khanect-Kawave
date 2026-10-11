const MONEY_PATTERN = /^-?\d+\.\d{2}$/
const QTY_PATTERN = /^-?\d+(?:\.\d{1,4})?$/

export function isMoneyString(value: string): boolean {
  return MONEY_PATTERN.test(value.trim())
}

export function isQuantityString(value: string): boolean {
  const trimmed = value.trim()
  if (!QTY_PATTERN.test(trimmed)) {
    return false
  }
  const [, fraction = ""] = trimmed.split(".")
  return fraction.length <= 4
}

export function isWholeQuantity(value: string): boolean {
  if (!isQuantityString(value)) {
    return false
  }
  const [, fraction = ""] = value.trim().split(".")
  return /^0*$/.test(fraction)
}

function digitsToBigInt(digits: string): bigint {
  const stripped = digits.replace(/^0+/, "")
  return BigInt(stripped === "" ? "0" : stripped)
}

function toScaled(value: string, scale: number): bigint {
  const trimmed = value.trim()
  const negative = trimmed.startsWith("-")
  const unsigned = negative ? trimmed.slice(1) : trimmed
  const [whole, fraction = ""] = unsigned.split(".")
  const padded = fraction.padEnd(scale, "0")
  const amount = digitsToBigInt(`${whole}${padded}`)
  return negative ? -amount : amount
}

/** Staff input: integer / 1 / 2 decimals → canonical scale-2. No float. No silent truncation. */
export function parseStaffMoney(value: string): string | null {
  const trimmed = value.trim()
  if (!trimmed) {
    return null
  }
  if (/[eE+]/.test(trimmed)) {
    return null
  }
  if (!/^-?\d+(?:\.\d{1,2})?$/.test(trimmed)) {
    return null
  }
  return fromScaled(toScaled(trimmed, 2), 2)
}

function fromScaled(amount: bigint, scale: number): string {
  const negative = amount < 0n
  const abs = negative ? -amount : amount
  const factor = 10n ** BigInt(scale)
  const whole = abs / factor
  const fraction = (abs % factor).toString().padStart(scale, "0")
  return `${negative ? "-" : ""}${whole.toString()}.${fraction}`
}

function roundHalfAwayFromZero(
  amount: bigint,
  fromScale: number,
  toScale: number
): bigint {
  if (fromScale === toScale) {
    return amount
  }
  if (fromScale < toScale) {
    return amount * 10n ** BigInt(toScale - fromScale)
  }
  const factor = 10n ** BigInt(fromScale - toScale)
  const sign = amount < 0n ? -1n : 1n
  const abs = amount < 0n ? -amount : amount
  const quot = abs / factor
  const rem = abs % factor
  if (rem * 2n >= factor) {
    return sign * (quot + 1n)
  }
  return sign * quot
}

export function addMoney(left: string, right: string): string {
  if (!isMoneyString(left) || !isMoneyString(right)) {
    throw new Error("money must be a scale-2 decimal string")
  }
  return fromScaled(toScaled(left, 2) + toScaled(right, 2), 2)
}

export function subMoney(left: string, right: string): string {
  if (!isMoneyString(left) || !isMoneyString(right)) {
    throw new Error("money must be a scale-2 decimal string")
  }
  return fromScaled(toScaled(left, 2) - toScaled(right, 2), 2)
}

export function sumMoney(values: string[]): string {
  return values.reduce((total, value) => addMoney(total, value), "0.00")
}

/** Draft preview only. Posted totals come from the server. */
/** Remaining-value allocation mirrors packed PO receipt posting. Final receipt takes all remaining cents. */
export function allocateRemainingReceiptValue(
  remainingValue: string,
  receiptQuantity: string,
  remainingQuantity: string
): string {
  if (
    !isMoneyString(remainingValue) ||
    !quantityPositive(receiptQuantity) ||
    !quantityPositive(remainingQuantity) ||
    quantityGreater(receiptQuantity, remainingQuantity)
  ) {
    throw new Error("invalid receipt allocation")
  }
  if (toScaled(receiptQuantity, 4) === toScaled(remainingQuantity, 4)) {
    return remainingValue
  }
  const cents = toScaled(remainingValue, 2)
  const receipt = toScaled(receiptQuantity, 4)
  const remaining = toScaled(remainingQuantity, 4)
  const numerator = cents * receipt
  const quotient = numerator / remaining
  const remainder = numerator % remaining
  return fromScaled(remainder * 2n >= remaining ? quotient + 1n : quotient, 2)
}

export function multiplyMoneyByQuantity(
  unit: string,
  quantity: string
): string {
  if (!isMoneyString(unit) || !isQuantityString(quantity)) {
    throw new Error("invalid unit or quantity")
  }
  const product = toScaled(unit, 2) * toScaled(quantity, 4)
  return fromScaled(roundHalfAwayFromZero(product, 6, 2), 2)
}

/** A percent with at most 2 decimals (e.g. "10", "12.5"), or null. */
export function parsePercent(value: string): string | null {
  const canonical = parseStaffMoney(value)
  return canonical && !canonical.startsWith("-") ? canonical : null
}

/**
 * `amount × percent / 100`, rounded half away from zero to 2 decimals: the
 * server's conversion of a line discount percent to money.
 */
export function percentOfMoney(amount: string, percent: string): string {
  const rate = parsePercent(percent)
  if (!isMoneyString(amount) || !rate) {
    throw new Error("invalid amount or percent")
  }
  const product = toScaled(amount, 2) * toScaled(rate, 2)
  return fromScaled(roundHalfAwayFromZero(product, 6, 2), 2)
}

export function addQuantity(left: string, right: string): string {
  if (!isQuantityString(left) || !isQuantityString(right)) {
    throw new Error("quantity must be a decimal string up to 4 places")
  }
  return fromScaled(toScaled(left, 4) + toScaled(right, 4), 4)
}

export function subQuantity(left: string, right: string): string {
  if (!isQuantityString(left) || !isQuantityString(right)) {
    throw new Error("quantity must be a decimal string up to 4 places")
  }
  return fromScaled(toScaled(left, 4) - toScaled(right, 4), 4)
}

export function quantityGreater(left: string, right: string): boolean {
  if (!isQuantityString(left) || !isQuantityString(right)) {
    return false
  }
  return toScaled(left, 4) > toScaled(right, 4)
}

export function quantityPositive(value: string): boolean {
  return isQuantityString(value) && toScaled(value, 4) > 0n
}

export function moneyPositive(value: string): boolean {
  const canonical = parseStaffMoney(value)
  return (
    canonical !== null && !canonical.startsWith("-") && canonical !== "0.00"
  )
}

export function moneyAtLeast(left: string, right: string): boolean {
  const actual = parseStaffMoney(left)
  const required = parseStaffMoney(right)
  if (actual === null || required === null) return false
  return BigInt(actual.replace(".", "")) >= BigInt(required.replace(".", ""))
}

export function moneyEqual(left: string, right: string): boolean {
  const canonicalLeft = parseStaffMoney(left)
  const canonicalRight = parseStaffMoney(right)
  return (
    canonicalLeft !== null &&
    canonicalRight !== null &&
    canonicalLeft === canonicalRight
  )
}

export function formatQar(value: string): string {
  if (!isMoneyString(value)) {
    return value
  }
  const negative = value.startsWith("-")
  const unsigned = negative ? value.slice(1) : value
  const [whole, fraction] = unsigned.split(".")
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ",")
  return `${negative ? "-" : ""}QAR ${grouped}.${fraction}`
}

/** Display recorded quantities without padding; keep every significant decimal. */
export function displayQuantity(value: string): string {
  return value.replace(/(\.\d*?[1-9])0+$|\.0+$/, "$1")
}
