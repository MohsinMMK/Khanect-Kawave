import { useMemo } from "react"

import type { AppearanceLanguage } from "@/lib/appearance"
import {
  useLanguage,
  useT,
  type MessageKey,
  type Translate,
} from "@/lib/i18n/i18n"
import { DEFAULT_SHOP_ZONE } from "@/lib/shop-time"

import type {
  ConsoleLimit,
  ConsoleMember,
  ConsoleOperator,
  ConsoleShop,
} from "./console-api"

const MINUTE = 60_000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR

/** The interface language and its catalog, for the Console's wording. */
export type ConsoleWords = { t: Translate; language: AppearanceLanguage }

export function useConsoleWords(): ConsoleWords {
  const t = useT()
  const language = useLanguage()
  return useMemo(() => ({ t, language }), [t, language])
}

/** Western digits in both languages, as the rest of the app shows numbers. */
function locale(language: AppearanceLanguage): string {
  return language === "ar" ? "ar-QA-u-nu-latn" : "en-GB"
}

/** A count or amount in the Console's language, with Western digits: "1,234". */
export function formatConsoleNumber(
  value: number,
  language: AppearanceLanguage,
  options?: Intl.NumberFormatOptions
): string {
  return value.toLocaleString(locale(language), options)
}

/** Each plan limit's column and row label. */
export const LIMIT_LABEL_KEYS = {
  members: "console.limit.members",
  owners: "console.limit.owners",
  accountants: "console.limit.accountants",
  cashiers: "console.limit.cashiers",
  locations: "console.limit.locations",
  products: "console.limit.products",
  document_emails: "console.limit.document_emails",
} as const satisfies Record<ConsoleLimit, MessageKey>

/** A date in Qatar time (or `timeZone`), such as "4 Oct 2026". */
export function formatConsoleDate(
  instant: string,
  language: AppearanceLanguage,
  timeZone: string = DEFAULT_SHOP_ZONE
): string {
  return new Date(instant).toLocaleDateString(locale(language), {
    timeZone,
    day: "numeric",
    month: "short",
    year: "numeric",
  })
}

/** Today's date in `timeZone` as YYYY-MM-DD, for date pickers. */
export function consoleToday(timeZone: string, now = new Date()): string {
  return now.toLocaleDateString("en-CA", { timeZone })
}

/** How far `timeZone`'s wall clock is ahead of UTC at `instant`. */
function zoneOffsetMs(instant: number, timeZone: string): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).formatToParts(new Date(instant))
  const part = (type: Intl.DateTimeFormatPartTypes) =>
    Number(parts.find((entry) => entry.type === type)?.value)
  const wall = Date.UTC(
    part("year"),
    part("month") - 1,
    part("day"),
    part("hour"),
    part("minute"),
    part("second")
  )
  return wall - instant
}

/**
 * The last second of a YYYY-MM-DD day in `timeZone`, as an instant: a
 * trial or extra chosen to end on a day lasts through it.
 */
export function endOfConsoleDay(date: string, timeZone: string): string {
  const [year, month, day] = date.split("-").map(Number)
  const nextMidnight = Date.UTC(year, month - 1, day + 1)
  const start = nextMidnight - zoneOffsetMs(nextMidnight, timeZone)
  return new Date(start - 1000).toISOString()
}

/** A moment in Qatar time (or `timeZone`), such as "4 Oct 2026, 14:05". */
export function formatConsoleDateTime(
  instant: string,
  language: AppearanceLanguage,
  timeZone: string = DEFAULT_SHOP_ZONE
): string {
  return new Date(instant).toLocaleString(locale(language), {
    timeZone,
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  })
}

/**
 * "just now", "5 minutes ago", "yesterday"; older than a month falls back to
 * the date. `now` is passed in so tests and a ticking page agree.
 */
export function formatRelativeTime(
  instant: string,
  now: number,
  { t, language }: ConsoleWords
): string {
  const then = new Date(instant).getTime()
  if (Number.isNaN(then)) return ""
  const elapsed = Math.max(0, now - then)
  if (elapsed < MINUTE) return t("console.justNow")
  const relative = new Intl.RelativeTimeFormat(locale(language), {
    numeric: "auto",
  })
  if (elapsed < HOUR)
    return relative.format(-Math.floor(elapsed / MINUTE), "minute")
  if (elapsed < DAY) return relative.format(-Math.floor(elapsed / HOUR), "hour")
  if (elapsed < 30 * DAY)
    return relative.format(-Math.floor(elapsed / DAY), "day")
  return t("console.onDate", { date: formatConsoleDate(instant, language) })
}

/** "3 hours ago", or "Not opened yet" for a shop or person never seen. */
export function lastActiveWhen(
  lastSeen: string | null,
  now: number,
  words: ConsoleWords
): string {
  return lastSeen
    ? formatRelativeTime(lastSeen, now, words)
    : words.t("console.notOpenedYet")
}

export function lastActiveLabel(
  lastSeen: string | null,
  now: number,
  words: ConsoleWords
): string {
  return lastSeen
    ? words.t("console.lastActive", {
        when: formatRelativeTime(lastSeen, now, words),
      })
    : words.t("console.notOpenedYet")
}

/**
 * The shop owner's name and email: "Sara Ali · sara@example.com", or
 * "Sara Ali (sara@example.com)" inside a sentence. The server sends an empty
 * name when the owner has none; the email then stands alone, as in the users
 * list.
 */
export function ownerWithEmail(
  shop: Pick<ConsoleShop, "owner_name" | "owner_email">,
  style: "list" | "sentence" = "list"
): string {
  const name = shop.owner_name.trim()
  if (!name) return shop.owner_email
  return style === "sentence"
    ? `${name} (${shop.owner_email})`
    : `${name} · ${shop.owner_email}`
}

const MEMBER_ROLE_KEYS = {
  admin: "console.role.admin",
  accountant: "console.role.accountant",
  cashier: "console.role.cashier",
} as const satisfies Record<ConsoleMember["role"], string>

export function memberRoleLabel(
  role: ConsoleMember["role"],
  t: Translate
): string {
  return t(MEMBER_ROLE_KEYS[role])
}

const OPERATOR_ROLE_KEYS = {
  super_admin: "console.operatorRole.super_admin",
  support: "console.operatorRole.support",
  viewer: "console.operatorRole.viewer",
} as const satisfies Record<ConsoleOperator["role"], string>

/** A Console operator's role: Super admin, Support or Viewer. */
export function operatorRoleLabel(
  role: ConsoleOperator["role"],
  t: Translate
): string {
  return t(OPERATOR_ROLE_KEYS[role])
}

const MEMBER_STATUS_KEYS = {
  active: "console.member.active",
  suspended: "console.member.suspended",
  revoked: "console.member.revoked",
} as const satisfies Record<ConsoleMember["status"], string>

export function memberStatusLabel(
  status: ConsoleMember["status"],
  t: Translate
): string {
  return t(MEMBER_STATUS_KEYS[status])
}

const BUSINESS_TYPE_KEYS = {
  electronics: "console.businessType.electronics",
  general_retail: "console.businessType.generalRetail",
  restaurant: "console.businessType.restaurant",
} as const

export function businessTypeLabel(
  profile: keyof typeof BUSINESS_TYPE_KEYS,
  t: Translate
): string {
  const key = BUSINESS_TYPE_KEYS[profile]
  return key ? t(key) : profile
}

const APPROVED_VIA_KEYS = {
  code: "console.approvedVia.code",
  link: "console.approvedVia.link",
  command: "console.approvedVia.command",
  console: "console.approvedVia.console",
  automatic: "console.approvedVia.automatic",
} as const satisfies Record<NonNullable<ConsoleShop["approved_via"]>, string>

export function approvedViaLabel(
  via: ConsoleShop["approved_via"],
  t: Translate
): string {
  return via ? t(APPROVED_VIA_KEYS[via]) : ""
}

/**
 * The shop's tax status. `not_configured`, the value every new shop starts
 * with, is translated; any other stored value reads in plain capitals.
 */
export function taxStatusLabel(value: string, t: Translate): string {
  if (value === "not_configured") return t("console.tax.notConfigured")
  return readableValue(value)
}

/** A stored value such as `not_configured` in plain capitals: "Not configured". */
export function readableValue(value: string): string {
  const spaced = value.replaceAll("_", " ")
  return spaced.charAt(0).toUpperCase() + spaced.slice(1)
}
