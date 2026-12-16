import type { AppearanceLanguage } from "@/lib/appearance"
import type { MessageKey, Translate } from "@/lib/i18n/i18n"
import { formatCount, formatMoneyIn } from "@/lib/money"
import { shopTimeZone } from "@/lib/shop-location"
import { formatShopTime, shopDay, shopToday } from "@/lib/shop-time"

import type { AiOffer, AiPage, AiProvider } from "./ai-api"

/**
 * The last moment that is still paid for. A term ends at the first moment it
 * no longer covers, so one that ends at midnight was paid until the day before.
 */
export const lastPaid = (endsAt: string): string =>
  new Date(Date.parse(endsAt) - 1).toISOString()

/** The companies' own names, the same in every language. */
export const AI_PROVIDER_NAMES: Record<AiProvider, string> = {
  openai: "OpenAI",
  deepseek: "DeepSeek",
}

/**
 * A day as a person says it, such as "17 January" or "17 يناير", in the
 * shop's time zone and with the digits the rest of the app uses.
 */
export function aiDay(
  instant: string | null | undefined,
  language: AppearanceLanguage,
  withYear = false
): string | null {
  const at = instant ? Date.parse(instant) : Number.NaN
  if (!Number.isFinite(at)) return null
  return new Intl.DateTimeFormat(language === "ar" ? "ar-u-nu-latn" : "en-GB", {
    day: "numeric",
    month: "long",
    ...(withYear ? { year: "numeric" } : {}),
    timeZone: shopTimeZone(),
  }).format(at)
}

const PLURALS = {
  en: new Intl.PluralRules("en"),
  ar: new Intl.PluralRules("ar"),
} satisfies Record<AppearanceLanguage, Intl.PluralRules>

/** The forms a counted word is written in; Arabic uses them all. */
type PluralForm = "one" | "two" | "few" | "many" | "other"
type Counted<Key> = Key extends `${infer Word}.many` ? Word : never
type CountedWord = Counted<MessageKey>

/** A count with its word, such as "1 question", "3 أسئلة" or "11 سؤالًا". */
export function countOf(
  t: Translate,
  language: AppearanceLanguage,
  word: CountedWord,
  count: number
): string {
  const rule = PLURALS[language].select(count)
  const form: PluralForm = rule === "zero" ? "other" : rule
  return t(`${word}.${form}` as MessageKey, { count: formatCount(count) })
}

/** A day and time, such as "Today, 10:42" or "12 March, 09:15". */
export function aiMoment(
  instant: string,
  t: Translate,
  language: AppearanceLanguage
): string {
  const time = formatShopTime(new Date(instant))
  return shopDay(instant) === shopToday()
    ? t("settings.ai.key.today", { time })
    : t("settings.ai.key.dayTime", {
        date: aiDay(instant, language) ?? "",
        time,
      })
}

/** Whole days of the shop's calendar from today until an instant. */
export function daysUntil(instant: string): number {
  const day = shopDay(instant)
  if (!day) return 0
  return Math.round((Date.parse(day) - Date.parse(shopToday())) / 86_400_000)
}

/** A plan with how long it is paid for, such as "Standard, yearly". */
export function planTerm(
  name: string,
  months: number,
  t: Translate,
  language: AppearanceLanguage
): string {
  const term =
    months === 1 || months === 6 || months === 12
      ? t(`settings.ai.planTerm.${months}`)
      : countOf(t, language, "settings.ai.months", months)
  return t("settings.ai.planTerm", { name, term })
}

/** A price in its own currency, at the decimals it was set with. */
export const aiPrice = (amount: string, currency: string): string =>
  formatMoneyIn(amount, currency, amount.split(".")[1]?.length ?? 0)

/** Packs of extra questions that are for sale now. */
export const extraOffers = (page: AiPage): AiOffer[] =>
  page.plans.filter(({ kind, price_1 }) => kind === "extra" && price_1 !== null)
