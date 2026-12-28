import { isJob } from "@/lib/jobs"
import type { Job } from "@/lib/types"
import type { Role, UserRecord } from "@/lib/types"
import type { MessageKey } from "@/lib/i18n/i18n"
import { MAX_WARRANTY_DAYS } from "@/lib/settings-query"
import { isRecord } from "@/lib/utils"

export type SettingsSection =
  | "profile"
  | "security"
  | "communication"
  | "shop"
  | "locations"
  | "warranty"
  | "quick-keys"
  | "tables"
  | "rooms"
  | "delivery-apps"
  | "documents"
  | "team"
  | "system"
  | "appearance"
  | "devices"
  | "capabilities"
  | "readiness"
  | "support"
  | "data"
  | "roles"
  | "sidebar"
  | "custom-fields"
  | "tags"
  | "agents"
  | "ai"
  | "integrations"
  | "activity"
  | "trash"

/**
 * Who is looking at Settings. `capabilities` are the session strings
 * (`member_manage`, `business_configure`). Owners keep every section they
 * have today even when that list is missing. `warrantiesEnabled` false hides
 * Warranty; leave it unset until the shop settings answer arrives.
 */
type SettingsAudience = {
  role: Role
  capabilities?: readonly string[]
  warrantiesEnabled?: boolean
  /** Signed in with an email account (support and data need one). */
  managed?: boolean
  /** The shop serves tables (Features). Tables shows only when true. */
  tableServiceEnabled?: boolean
  /** The shop lets rooms (Features). Rooms shows only when true. */
  roomsEnabled?: boolean
  /** The shop delivers orders (Features). Delivery apps shows only when true. */
  deliveryEnabled?: boolean
}

function allows(audience: SettingsAudience, capability: string): boolean {
  if (audience.role === "owner") return true
  return audience.capabilities?.includes(capability) ?? false
}

/**
 * Sections this person can use. View-only shop policy is hidden (rule 10).
 * Warranty is owner and accountant while that retail capability is on
 * (accountants manage policies; shop defaults stay owner-only). Quick keys
 * are for people who manage items. Tables (the table plan) is for people who
 * configure the business while table service is on, and Delivery apps while
 * delivery and table service are on. Readiness stays
 * owner-only.
 */
export function settingsSectionVisible(
  section: SettingsSection,
  audience: SettingsAudience
): boolean {
  if (section === "readiness") return audience.role === "owner"
  if (section === "support") return audience.managed === true
  if (section === "data")
    return audience.managed === true && audience.role === "owner"
  if (section === "warranty" && audience.warrantiesEnabled === false)
    return false
  switch (section) {
    case "profile":
    case "security":
    case "communication":
    case "appearance":
    case "devices":
    case "system":
    case "sidebar":
      return true
    case "roles":
    case "ai":
    case "integrations":
      // Job defaults, who pays for AI and what other applications may read
      // are the owner's alone (server: owner + password).
      return audience.role === "owner"
    case "custom-fields":
    case "tags":
      return allows(audience, "schema_manage")
    case "agents":
      return allows(audience, "agents_manage")
    case "trash":
      return allows(audience, "business_configure")
    case "activity":
      return audience.role === "owner" || audience.role === "accountant"
    case "shop":
    case "capabilities":
      return allows(audience, "business_configure")
    case "team":
      return allows(audience, "member_manage")
    case "quick-keys":
      return allows(audience, "catalog_write")
    case "tables":
      return (
        audience.tableServiceEnabled === true &&
        allows(audience, "business_configure")
      )
    case "rooms":
      return (
        audience.roomsEnabled === true && allows(audience, "business_configure")
      )
    case "delivery-apps":
      // Sell offers channels on delivery orders, which need table service.
      return (
        audience.deliveryEnabled === true &&
        audience.tableServiceEnabled === true &&
        allows(audience, "business_configure")
      )
    case "warranty":
    case "locations":
    case "documents":
      return audience.role === "owner" || audience.role === "accountant"
    default:
      return false
  }
}

export type EditorStage = "edit" | "review" | "success"
export type RoleFilter = "all" | Job
export type StatusFilter = "all" | "active" | "inactive"

export function requireUsers(value: UserRecord[]): UserRecord[] {
  const candidate: unknown = value
  if (
    !Array.isArray(candidate) ||
    candidate.some(
      (row) =>
        !isRecord(row) ||
        typeof row.id !== "string" ||
        typeof row.username !== "string" ||
        !isJob(row.role) ||
        typeof row.is_active !== "boolean"
    )
  ) {
    throw new Error(
      "Some staff details did not load. Reload and try again; nothing was changed."
    )
  }
  return value
}

export function errorMessage(error: unknown): string {
  return error instanceof Error
    ? error.message
    : "Something went wrong. Try again."
}

/**
 * UTF-8 byte length, mirroring the server rule that trims the name and
 * rejects it when empty or longer than 120 bytes (`domain/settings.rs`).
 * Character counts do not match: non-ASCII names reach the limit sooner
 * (120 English letters, about 60 Arabic letters).
 */
function shopNameByteLength(value: string): number {
  return new TextEncoder().encode(value).length
}

export type ShopNameProblem = "required" | "tooLong"

/** Settings and setup say the same thing about the shop name. */
export const SHOP_NAME_MESSAGES: Record<ShopNameProblem, MessageKey> = {
  required: "settings.shop.name.required",
  tooLong: "settings.shop.name.tooLong",
}

export function shopNameError(value: string): ShopNameProblem | undefined {
  const trimmed = value.trim()
  if (!trimmed) return "required"
  if (shopNameByteLength(trimmed) > 120) return "tooLong"
  return undefined
}

/**
 * Splits a server-provided readiness `action_href` (path plus query string)
 * into a router `to` + `search` pair so the link navigates without a full
 * page reload.
 */
export function readinessTarget(href: string): {
  to: string
  search: Record<string, string>
} {
  const [to, query] = href.split("?", 2)
  const search: Record<string, string> = {}
  if (query) {
    for (const [key, value] of new URLSearchParams(query)) search[key] = value
  }
  return { to: to || "/", search }
}

export type WarrantyDaysProblem = "whole" | "range"

/** Blank is allowed (no default); otherwise whole days up to the server limit. */
export function warrantyDaysError(
  value: string
): WarrantyDaysProblem | undefined {
  const trimmed = value.trim()
  if (!trimmed) return undefined
  if (!/^\d+$/.test(trimmed)) return "whole"
  const days = Number(trimmed)
  if (!Number.isSafeInteger(days) || days > MAX_WARRANTY_DAYS) return "range"
  return undefined
}

export function usernameError(value: string): string | undefined {
  const trimmed = value.trim()
  if (trimmed.length < 3 || trimmed.length > 32) {
    return "Username must be 3 to 32 characters."
  }
  if (!/^[A-Za-z0-9_]+$/.test(trimmed)) {
    return "Use letters, numbers, or underscores only."
  }
  return undefined
}

export function passwordError(value: string): string | undefined {
  if (value.length < 12 || value.length > 200) {
    return "Password must be 12 to 200 characters."
  }
  for (const character of value) {
    const codePoint = character.codePointAt(0)
    if (codePoint !== undefined && (codePoint <= 31 || codePoint === 127)) {
      return "Password cannot contain control characters."
    }
  }
  return undefined
}
