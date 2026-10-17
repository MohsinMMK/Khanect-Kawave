import { useMemo } from "react"

import type { AppearanceLanguage } from "@/lib/appearance"
import { useLanguage, useT, type Translate } from "@/lib/i18n/i18n"
import { QATAR_ZONE } from "@/lib/qatar"

import type { ConsoleMember, ConsoleShop } from "./console-api"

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

/** A date in Qatar time, such as "4 Oct 2026". */
export function formatConsoleDate(
  instant: string,
  language: AppearanceLanguage
): string {
  return new Date(instant).toLocaleDateString(locale(language), {
    timeZone: QATAR_ZONE,
    day: "numeric",
    month: "short",
    year: "numeric",
  })
}

/** A moment in Qatar time, such as "4 Oct 2026, 14:05". */
export function formatConsoleDateTime(
  instant: string,
  language: AppearanceLanguage
): string {
  return new Date(instant).toLocaleString(locale(language), {
    timeZone: QATAR_ZONE,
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

export function activeUsersLabel(shop: ConsoleShop, t: Translate): string {
  return t("console.activeUsers", { count: shop.members_active })
}

export function userCountLabel(count: number, t: Translate): string {
  return t(count === 1 ? "console.userCountOne" : "console.userCountMany", {
    count,
  })
}

export type ShopBadge = {
  label: string
  variant: "success" | "warning" | "secondary" | "destructive"
}

/** The words for where a shop stands: setup, approval and its own state. */
export function shopBadges(shop: ConsoleShop, t: Translate): ShopBadge[] {
  const badges: ShopBadge[] = []
  if (shop.status === "failed")
    badges.push({ label: t("console.badge.failed"), variant: "destructive" })
  else if (shop.status === "suspended")
    badges.push({ label: t("console.badge.suspended"), variant: "destructive" })
  else if (shop.status === "provisioning" || !shop.setup_finished)
    badges.push({ label: t("console.badge.settingUp"), variant: "secondary" })
  if (shop.access_status === "approved")
    badges.push({ label: t("console.badge.approved"), variant: "success" })
  else if (shop.setup_finished && shop.status !== "failed")
    badges.push({ label: t("console.badge.waiting"), variant: "warning" })
  return badges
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
