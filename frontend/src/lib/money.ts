/// Money strings at the shop currency's minor units (`shop-location.ts`):
/// 2 for QAR, 3 for KWD, 0 for JPY. The server sends amounts at that scale;
/// the helpers work on exact integers, never floats.
import { shopCurrency, shopMoneyScale } from "./shop-location"

const QTY_PATTERN = /^-?\d+(?:\.\d{1,4})?$/
const DECIMAL_PATTERN = /^-?\d+(?:\.(\d+))?$/
/** Percents keep two decimals whatever the currency. */
const PERCENT_SCALE = 2

/**
 * An amount at the shop's minor units. A two-decimal amount such as "0.00"
 * also passes when it is exact at those units (any in a KWD shop, whole ones
 * in a JPY shop), so fixed two-decimal values stay valid everywhere.
 */
export function isMoneyString(value: string): boolean {
  const match = DECIMAL_PATTERN.exec(value.trim())
  if (!match) return false
  const fraction = match[1]
  const scale = shopMoneyScale()
  if (fraction === undefined) return scale === 0
  if (fraction.length === scale) return true
  return fraction.length === 2 && /^0*$/.test(fraction.slice(scale))
}

/** Zero at the shop's minor units: "0.00", "0.000" or "0". */
export function zeroMoney(): string {
  return fromScaled(0n, shopMoneyScale())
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

/** Callers validate first: any digits beyond `scale` are zeros. */
function toScaled(value: string, scale: number): bigint {
  const trimmed = value.trim()
  const negative = trimmed.startsWith("-")
  const unsigned = negative ? trimmed.slice(1) : trimmed
  const [whole, fraction = ""] = unsigned.split(".")
  const padded = fraction.slice(0, scale).padEnd(scale, "0")
  const amount = digitsToBigInt(`${whole}${padded}`)
  return negative ? -amount : amount
}

function parseDecimal(value: string, scale: number): string | null {
  const trimmed = value.trim()
  const match = DECIMAL_PATTERN.exec(trimmed)
  if (!match || (match[1] !== undefined && match[1].length > scale)) {
    return null
  }
  return fromScaled(toScaled(trimmed, scale), scale)
}

/**
 * Staff input: a whole number or up to the shop's minor units of decimals →
 * the canonical amount at those units. No float. No silent truncation.
 */
export function parseStaffMoney(
  value: string,
  scale = shopMoneyScale()
): string | null {
  return parseDecimal(value, scale)
}

/** Canonical money at the shop's minor units, or an error for any other value. */
function scaledMoney(value: string): bigint {
  if (!isMoneyString(value)) {
    throw new Error("money must be a decimal string at the shop's minor units")
  }
  return toScaled(value, shopMoneyScale())
}

function fromScaled(amount: bigint, scale: number): string {
  const negative = amount < 0n
  const abs = negative ? -amount : amount
  const factor = 10n ** BigInt(scale)
  const whole = abs / factor
  if (scale === 0) return `${negative ? "-" : ""}${whole.toString()}`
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

/** An amount in the shop's minor units, for ratios that round once at the end. */
export function minorUnits(value: string): bigint {
  return scaledMoney(value)
}

/** The amount that many of the shop's minor units make. */
export function moneyFromMinorUnits(units: bigint): string {
  return fromScaled(units, shopMoneyScale())
}

export function addMoney(left: string, right: string): string {
  return fromScaled(scaledMoney(left) + scaledMoney(right), shopMoneyScale())
}

export function subMoney(left: string, right: string): string {
  return fromScaled(scaledMoney(left) - scaledMoney(right), shopMoneyScale())
}

export function sumMoney(values: string[]): string {
  return values.reduce((total, value) => addMoney(total, value), zeroMoney())
}

/**
 * The mean of amounts at the shop's minor units, rounded half away from
 * zero to those units (a footer's Average); null for no amounts.
 */
export function averageMoney(values: readonly string[]): string | null {
  if (!values.length) return null
  const total = values.reduce((sum, value) => sum + scaledMoney(value), 0n)
  return divideScaled(total, BigInt(values.length))
}

/**
 * A total shared over `count` parts (sales over a sale count), rounded half
 * away from zero to the shop's minor units; null for no parts.
 */
export function divideMoney(total: string, count: number): string | null {
  if (!Number.isInteger(count) || count <= 0) return null
  return divideScaled(scaledMoney(total), BigInt(count))
}

function divideScaled(total: bigint, count: bigint): string {
  const sign = total < 0n ? -1n : 1n
  const abs = total < 0n ? -total : total
  const quotient = abs / count
  const rounded = (abs % count) * 2n >= count ? quotient + 1n : quotient
  return fromScaled(sign * rounded, shopMoneyScale())
}

/** Negative, zero or positive as `left` is below, equal to or above `right`. */
export function compareMoney(left: string, right: string): number {
  const difference = scaledMoney(left) - scaledMoney(right)
  return difference < 0n ? -1 : difference > 0n ? 1 : 0
}

/**
 * A cell's raw value as an amount at the shop's minor units, for exact
 * footer figures: a money string, staff-style input such as "12.5", or a
 * number holding an amount (`Number("12.50")`). Null when it is none.
 */
export function moneyOf(value: string | number | null): string | null {
  if (value === null) return null
  if (typeof value === "number") {
    if (!Number.isFinite(value)) return null
    return parseStaffMoney(value.toFixed(shopMoneyScale()))
  }
  const trimmed = value.trim()
  if (trimmed === "") return null
  if (isMoneyString(trimmed)) {
    return fromScaled(scaledMoney(trimmed), shopMoneyScale())
  }
  return parseStaffMoney(trimmed)
}

/** Draft preview only. Posted totals come from the server. */
/** Remaining-value allocation mirrors packed PO receipt posting. Final receipt takes all remaining minor units. */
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
  const scale = shopMoneyScale()
  const minorUnits = toScaled(remainingValue, scale)
  const receipt = toScaled(receiptQuantity, 4)
  const remaining = toScaled(remainingQuantity, 4)
  const numerator = minorUnits * receipt
  const quotient = numerator / remaining
  const remainder = numerator % remaining
  return fromScaled(
    remainder * 2n >= remaining ? quotient + 1n : quotient,
    scale
  )
}

/**
 * `total` in `ways` shares that add up to it exactly: the minor units left
 * over go one each to the first shares. Splitting a bill evenly.
 */
export function splitMoneyEvenly(total: string, ways: number): string[] {
  if (!isMoneyString(total) || total.trim().startsWith("-")) {
    throw new Error("invalid total")
  }
  if (!Number.isInteger(ways) || ways < 1) throw new Error("invalid ways")
  const scale = shopMoneyScale()
  const units = toScaled(total, scale)
  const count = BigInt(ways)
  const base = units / count
  const extra = units % count
  return Array.from({ length: ways }, (_, index) =>
    fromScaled(base + (BigInt(index) < extra ? 1n : 0n), scale)
  )
}

/**
 * `amount × part / whole`, rounded half away from zero to the shop's minor
 * units: one guest's part of a bill by the items they had.
 */
export function shareOfMoney(
  amount: string,
  part: string,
  whole: string
): string {
  if (!isMoneyString(amount) || !isMoneyString(part) || !isMoneyString(whole)) {
    throw new Error("invalid amount")
  }
  const scale = shopMoneyScale()
  const wholeUnits = toScaled(whole, scale)
  if (wholeUnits <= 0n) throw new Error("invalid whole")
  const product = toScaled(amount, scale) * toScaled(part, scale)
  // Half away from zero: (2|p| + w) / 2w on the magnitude.
  const negative = product < 0n
  const magnitude = negative ? -product : product
  const rounded = (2n * magnitude + wholeUnits) / (2n * wholeUnits)
  return fromScaled(negative ? -rounded : rounded, scale)
}

export function multiplyMoneyByQuantity(
  unit: string,
  quantity: string
): string {
  if (!isMoneyString(unit) || !isQuantityString(quantity)) {
    throw new Error("invalid unit or quantity")
  }
  const scale = shopMoneyScale()
  const product = toScaled(unit, scale) * toScaled(quantity, 4)
  return fromScaled(roundHalfAwayFromZero(product, scale + 4, scale), scale)
}

/** A percent with at most 2 decimals (e.g. "10", "12.5"), or null. */
export function parsePercent(value: string): string | null {
  const canonical = parseDecimal(value, PERCENT_SCALE)
  return canonical && !canonical.startsWith("-") ? canonical : null
}

/** "10" for "10.00" and "12.5" for "12.50": a percent as staff typed it. */
export function plainPercent(value: string): string {
  return value.includes(".") ? value.replace(/\.?0+$/, "") : value
}

/**
 * `amount × percent / 100`, rounded half away from zero to the shop's minor
 * units: the server's conversion of a line discount percent to money.
 */
export function percentOfMoney(amount: string, percent: string): string {
  const rate = parsePercent(percent)
  if (!isMoneyString(amount) || !rate) {
    throw new Error("invalid amount or percent")
  }
  const scale = shopMoneyScale()
  const product = toScaled(amount, scale) * toScaled(rate, PERCENT_SCALE)
  // The product carries the amount's scale plus the percent's two decimals;
  // dividing by 100 adds two more.
  return fromScaled(
    roundHalfAwayFromZero(product, scale + PERCENT_SCALE + 2, scale),
    scale
  )
}

/**
 * Money value of a line's staff discount: the amount as given, or a percent
 * of the line's gross converted like the server (half away from zero at the
 * shop's minor units). The shop currency's zero when there is no discount;
 * null while the gross or discount cannot be computed. Shared by Sell and
 * the invoice editor.
 */
export function lineDiscountAmount(
  gross: string | null,
  discount: { discount_amount?: string; discount_percent?: string }
): string | null {
  if (discount.discount_amount) return parseStaffMoney(discount.discount_amount)
  if (!discount.discount_percent) return zeroMoney()
  if (!gross) return null
  try {
    return percentOfMoney(gross, discount.discount_percent)
  } catch {
    return null
  }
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

/** Staff input or an amount as exact minor units; null when it is neither. */
function minorUnitsOf(value: string): bigint | null {
  const canonical =
    parseStaffMoney(value) ?? (isMoneyString(value) ? value.trim() : null)
  return canonical === null ? null : toScaled(canonical, shopMoneyScale())
}

/**
 * The quantity at `unit` that comes to `total`, at most `decimals` places
 * (0–4), rounded half up without trailing zeros. Null when either amount isn't
 * positive or the quantity rounds to nothing.
 */
export function quantityForAmount(
  total: string,
  unit: string,
  decimals: number
): string | null {
  const amount = minorUnitsOf(total)
  const price = minorUnitsOf(unit)
  if (amount === null || price === null || amount <= 0n || price <= 0n) {
    return null
  }
  const places = Math.min(Math.max(Math.trunc(decimals), 0), 4)
  const quantity = (amount * 10n ** BigInt(places) * 2n + price) / (price * 2n)
  if (quantity <= 0n) return null
  const text = fromScaled(quantity, places)
  return places === 0 ? text : text.replace(/\.?0+$/, "")
}

export function moneyPositive(value: string): boolean {
  const amount = minorUnitsOf(value)
  return amount !== null && amount > 0n
}

export function moneyAtLeast(left: string, right: string): boolean {
  const actual = minorUnitsOf(left)
  const required = minorUnitsOf(right)
  if (actual === null || required === null) return false
  return actual >= required
}

export function moneyEqual(left: string, right: string): boolean {
  const amountLeft = minorUnitsOf(left)
  const amountRight = minorUnitsOf(right)
  return (
    amountLeft !== null && amountRight !== null && amountLeft === amountRight
  )
}

/**
 * How many decimals a typed amount may have in the shop currency, for
 * messages: "with up to 2 decimals" (QAR), "with up to 3 decimals" (KWD),
 * "with no decimals" (JPY).
 */
export function moneyDecimalsRule(scale = shopMoneyScale()): string {
  if (scale === 0) return "with no decimals"
  return `with up to ${scale} ${scale === 1 ? "decimal" : "decimals"}`
}

/** A count with Latin digits and thousands separators, such as "1,250". */
export function formatCount(value: number): string {
  return value.toLocaleString("en")
}

/**
 * An amount in the shop currency, such as "QAR 3,200.00", "KWD 1,250.500" or
 * "JPY 12,000". Anything else comes back unchanged.
 */
export function formatMoney(value: string): string {
  if (!isMoneyString(value)) {
    return value
  }
  return formatMoneyIn(value, shopCurrency(), shopMoneyScale())
}

/**
 * A valid amount in any currency at `scale` minor units, such as a sample
 * price for a country the owner is choosing. Pass an amount at that scale.
 */
export function formatMoneyIn(
  value: string,
  currency: string,
  scale: number
): string {
  const canonical = fromScaled(toScaled(value.trim(), scale), scale)
  const negative = canonical.startsWith("-")
  const unsigned = negative ? canonical.slice(1) : canonical
  const [whole, fraction] = unsigned.split(".")
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ",")
  return `${negative ? "-" : ""}${currency} ${grouped}${
    fraction === undefined ? "" : `.${fraction}`
  }`
}

/** Display recorded quantities without padding; keep every significant decimal. */
export function displayQuantity(value: string): string {
  return value.replace(/(\.\d*?[1-9])0+$|\.0+$/, "$1")
}
