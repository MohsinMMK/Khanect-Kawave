import { COUNTRIES, currencyLabel } from "@/lib/countries"
import type { AppearanceLanguage } from "@/lib/appearance"
import type { MessageKey, Translate } from "@/lib/i18n/i18n"
import { formatMoneyIn, parseStaffMoney } from "@/lib/money"
import { shopWallToUtc, utcToShopWall } from "@/lib/shop-time"
import type { StatusTone } from "@/lib/status-tones"

import type {
  ConsoleAiAllowance,
  ConsoleAiMethod,
  ConsoleAiPayer,
  ConsoleAiPayment,
  ConsoleAiPlan,
  ConsoleAiRequest,
  ConsoleAiShop,
  ConsoleAiShopStatus,
} from "./console-api"
import {
  formatConsoleDate,
  formatConsoleNumber,
  readableValue,
} from "./console-format"

const DAY_MS = 86_400_000

/** The lengths a plan is sold for, in months. */
export const AI_TERMS = [1, 6, 12] as const
export type AiTerm = (typeof AI_TERMS)[number]

/** The months every extra pack lasts (`docs/specs/ai.md`). */
export const AI_EXTRA_MONTHS = 12

/** Shown where a shop has no value, as the approved picture shows it. */
export const AI_NOTHING = "–"

export const AI_STATUSES = [
  "waiting",
  "active",
  "ending",
  "ended",
  "own_key",
  "none",
] as const satisfies readonly ConsoleAiShopStatus[]

export const AI_STATUS_KEYS: Record<ConsoleAiShopStatus, MessageKey> = {
  waiting: "console.ai.status.waiting",
  active: "console.ai.status.active",
  ending: "console.ai.status.ending",
  ended: "console.ai.status.ended",
  own_key: "console.ai.status.ownKey",
  none: "console.ai.status.none",
}

export const AI_STATUS_TONES: Record<ConsoleAiShopStatus, StatusTone> = {
  waiting: "warning",
  active: "success",
  ending: "warning",
  ended: "destructive",
  own_key: "muted",
  none: "muted",
}

export const AI_PAYER_KEYS: Record<ConsoleAiPayer, MessageKey> = {
  kawave: "console.ai.payer.kawave",
  own_key: "console.ai.payer.ownKey",
  off: "console.ai.payer.off",
}

export const AI_METHOD_KEYS: Record<ConsoleAiMethod, MessageKey> = {
  bank_transfer: "console.ai.method.bankTransfer",
  cash: "console.ai.method.cash",
  card: "console.ai.method.card",
  other: "console.ai.method.other",
}

/** How a payment was made; one added later reads as its stored word. */
export function aiMethodLabel(method: string | null, t: Translate): string {
  if (!method) return AI_NOTHING
  return method in AI_METHOD_KEYS
    ? t(AI_METHOD_KEYS[method as ConsoleAiMethod])
    : readableValue(method)
}

/** One row of the AI page: a shop, its open request, or both. */
export type AiShopRow = {
  business_id: string
  shop_name: string
  shop: ConsoleAiShop | null
  request: ConsoleAiRequest | null
  status: ConsoleAiShopStatus
}

/**
 * The shops with an open request first, longest waiting on top, then the
 * rest in the order the Console sent them. A request from a shop that never
 * used AI makes a row of its own.
 */
export function aiShopRows(
  shops: readonly ConsoleAiShop[],
  requests: readonly ConsoleAiRequest[]
): AiShopRow[] {
  const byShop = new Map(shops.map((shop) => [shop.business_id, shop]))
  const waiting = [...requests]
    .sort((a, b) => Date.parse(a.requested_at) - Date.parse(b.requested_at))
    .map((request) => ({
      business_id: request.business_id,
      shop_name: request.shop_name,
      shop: byShop.get(request.business_id) ?? null,
      request,
      status: "waiting" as const,
    }))
  const asked = new Set(waiting.map((row) => row.business_id))
  return [
    ...waiting,
    ...shops
      .filter((shop) => !asked.has(shop.business_id))
      .map((shop) => ({
        business_id: shop.business_id,
        shop_name: shop.shop_name,
        shop,
        request: null,
        status: shop.status in AI_STATUS_KEYS ? shop.status : ("none" as const),
      })),
  ]
}

/** "Ends in 3 days" or the status's own words. */
export function aiStatusLabel(
  row: AiShopRow,
  now: number,
  t: Translate,
  timeZone: string
): string {
  const ends = row.shop?.ends_at
  if (row.status !== "ending" || !ends) return t(AI_STATUS_KEYS[row.status])
  // Days of the calendar up to the last paid one, as "Paid until" shows it.
  const day = (instant: number) =>
    Date.parse(utcToShopWall(new Date(instant), timeZone).slice(0, 10))
  const days = Math.round((day(Date.parse(ends) - 1) - day(now)) / DAY_MS)
  if (days < 1) return t("console.ai.status.endingToday")
  if (days === 1) return t("console.ai.status.endingOne")
  return t("console.ai.status.endingMany", { count: days })
}

/** How long was paid for, as the list says it: "Monthly", "Yearly". */
export function aiTermLabel(months: number | null, t: Translate): string {
  if (months === null) return AI_NOTHING
  if (months === 1) return t("console.ai.term.monthly")
  if (months === 12) return t("console.ai.term.yearly")
  return t("console.ai.months", { count: months })
}

/** The same length as a choice: "1 month", "6 months", "12 months". */
export function aiMonthsLabel(months: number, t: Translate): string {
  if (months === 1) return t("console.ai.month")
  if (months === 12) return t("console.ai.months12")
  return t("console.ai.months", { count: months })
}

/** "Standard, 6 months", or a pack's name alone. */
export function aiRequestText(
  request: Pick<ConsoleAiRequest, "kind" | "plan_name" | "months">,
  t: Translate
): string {
  return request.kind === "extra"
    ? request.plan_name
    : t("console.ai.planAndMonths", {
        plan: request.plan_name,
        months: aiMonthsLabel(request.months, t),
      })
}

const SCALES = new Map(
  COUNTRIES.map((country) => [country.currency, country.minor_units])
)

/** Every book currency once, by name, for the currency choice. */
export const AI_CURRENCIES: ReadonlyMap<string, string> = new Map(
  COUNTRIES.map(
    (country) => [country.currency, currencyLabel(country)] as const
  ).sort(([, a], [, b]) => a.localeCompare(b, "en"))
)

/** A currency's decimals: 2 for QAR, 3 for KWD, 0 for JPY. */
export function aiCurrencyScale(currency: string): number {
  return SCALES.get(currency) ?? 2
}

/** An amount the server sent, at the currency's own decimals: "90.000" is "90.00" in QAR. */
export function aiPlainAmount(value: string, currency: string): string {
  const match = /^(-?\d+)(?:\.(\d*))?$/.exec(value.trim())
  if (!match) return value
  const scale = aiCurrencyScale(currency)
  const fraction = (match[2] ?? "").replace(/0+$/, "").padEnd(scale, "0")
  return fraction ? `${match[1]}.${fraction}` : match[1]
}

/** "QAR 1,250.00", in the plan's own currency rather than any shop's. */
export function aiAmount(value: string, currency: string): string {
  const plain = aiPlainAmount(value, currency)
  if (!/^-?\d+(\.\d+)?$/.test(plain)) return `${currency} ${value}`
  return formatMoneyIn(plain, currency, plain.split(".")[1]?.length ?? 0)
}

/** A typed amount above zero at the currency's decimals, or null. */
export function aiTypedAmount(value: string, currency: string): string | null {
  const amount = parseStaffMoney(value, aiCurrencyScale(currency))
  return amount !== null && /^\d/.test(amount) && /[1-9]/.test(amount)
    ? amount
    : null
}

/** Millionths of a US dollar as dollars; small sums keep four decimals. */
export function aiCost(micros: number, language: AppearanceLanguage): string {
  return formatConsoleNumber(micros / 1_000_000, language, {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: 2,
    maximumFractionDigits: 4,
  })
}

/** What a plan costs for `months`, or null when it is not sold for that long. */
export function aiPlanPrice(
  plan: Pick<ConsoleAiPlan, "kind" | "price_1" | "price_6" | "price_12">,
  months: number
): string | null {
  if (plan.kind === "extra" || months === 1) return plan.price_1
  if (months === 6) return plan.price_6
  return months === 12 ? plan.price_12 : null
}

/** The months a plan can be paid for; none for a pack, which has one price. */
export function aiPlanTerms(plan: ConsoleAiPlan): AiTerm[] {
  if (plan.kind === "extra") return []
  return AI_TERMS.filter((months) => aiPlanPrice(plan, months) !== null)
}

/**
 * `months` after a moment, at the same time of day in `timeZone`. A day the
 * month does not have becomes its last one, as the server counts it.
 */
export function addAiMonths(
  instant: number,
  months: number,
  timeZone: string
): number {
  const [day, time] = utcToShopWall(new Date(instant), timeZone).split("T")
  const [year, month, date] = day.split("-").map(Number)
  const last = new Date(Date.UTC(year, month + months, 0))
  last.setUTCDate(Math.min(date, last.getUTCDate()))
  const to = `${last.toISOString().slice(0, 10)}T${time}`
  return Date.parse(shopWallToUtc(to, timeZone)) + (instant % 60_000)
}

/** When the plan time already paid for ends, or null when none is left. */
export function aiPaidUntil(
  allowances: readonly ConsoleAiAllowance[],
  now: number
): number | null {
  const last = allowances
    .filter(
      (allowance) => allowance.source === "plan" && !allowance.cancelled_at
    )
    .reduce((end, allowance) => Math.max(end, Date.parse(allowance.ends_at)), 0)
  return last > now ? last : null
}

/**
 * The time a payment recorded now would pay for. A term that follows on
 * keeps counting from the first day of the ones before it, so a plan bought
 * on the 31st is back on the 31st after a short month.
 */
export function aiTermDates({
  kind,
  months,
  start,
  allowances,
  now,
  timeZone,
}: {
  kind: ConsoleAiPlan["kind"]
  months: number
  start: "after_current" | "now"
  allowances: readonly ConsoleAiAllowance[]
  now: number
  timeZone: string
}): { starts: number; ends: number } {
  if (kind === "extra")
    return { starts: now, ends: addAiMonths(now, AI_EXTRA_MONTHS, timeZone) }
  const starts = start === "after_current" ? aiPaidUntil(allowances, now) : null
  if (starts === null)
    return { starts: now, ends: addAiMonths(now, months, timeZone) }
  // Back through the months that follow one another to the first of them.
  const startOf = new Map(
    allowances
      .filter((allowance) => allowance.source === "plan")
      .map((item) => [Date.parse(item.ends_at), Date.parse(item.starts_at)])
  )
  let first = starts
  let passed = 0
  for (
    let before = startOf.get(first);
    before !== undefined && before < first;
    before = startOf.get(first)
  ) {
    first = before
    passed += 1
  }
  return { starts, ends: addAiMonths(first, passed + months, timeZone) }
}

/** The last day questions can be used: an end is the first moment after. */
export function aiLastDay(
  endsAt: string | number,
  language: AppearanceLanguage,
  timeZone: string
): string {
  return formatConsoleDate(
    new Date(new Date(endsAt).getTime() - 1).toISOString(),
    language,
    timeZone
  )
}

export type AiAllowanceState =
  | "running"
  | "later"
  | "used"
  | "ended"
  | "cancelled"

export const AI_ALLOWANCE_KEYS: Record<AiAllowanceState, MessageKey> = {
  running: "console.ai.allowance.running",
  later: "console.ai.allowance.later",
  used: "console.ai.allowance.used",
  ended: "console.ai.allowance.ended",
  cancelled: "console.ai.allowance.cancelled",
}

export const AI_ALLOWANCE_TONES: Record<AiAllowanceState, StatusTone> = {
  running: "success",
  later: "primary",
  used: "warning",
  ended: "muted",
  cancelled: "muted",
}

export function aiAllowanceState(
  allowance: ConsoleAiAllowance,
  now: number
): AiAllowanceState {
  if (allowance.cancelled_at) return "cancelled"
  if (Date.parse(allowance.starts_at) > now) return "later"
  if (Date.parse(allowance.ends_at) <= now) return "ended"
  return allowance.used >= allowance.questions ? "used" : "running"
}

/** Every question the shop can use right now on Kawave AI. */
export function aiQuestionsLeft(
  allowances: readonly ConsoleAiAllowance[],
  now: number
): number {
  return allowances
    .filter((allowance) => aiAllowanceState(allowance, now) === "running")
    .reduce((sum, item) => sum + item.questions - item.used, 0)
}

/** The payments a reversal already corrected. */
export function aiReversedIds(
  payments: readonly ConsoleAiPayment[]
): ReadonlySet<string> {
  return new Set(
    payments
      .map((payment) => payment.reverses_payment_id)
      .filter((id) => id !== null)
  )
}
