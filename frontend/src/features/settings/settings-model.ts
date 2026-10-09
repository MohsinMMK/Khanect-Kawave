import type {
  RetailCapabilities,
  Role,
  ShopSettings,
  UserRecord,
} from "@/lib/types"

export type SettingsSection =
  | "shop"
  | "locations"
  | "warranty"
  | "documents"
  | "team"
  | "system"
  | "appearance"
  | "devices"
  | "capabilities"
  | "readiness"
export type EditorStage = "edit" | "review" | "success"
export type RoleFilter = "all" | Role
export type StatusFilter = "all" | "active" | "inactive"

export const MAX_WARRANTY_DAYS = 2_147_483_647

export function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value)
}

export function requireSettings(value: ShopSettings): ShopSettings {
  const candidate: unknown = value
  if (
    !isRecord(candidate) ||
    typeof candidate.shop_name !== "string" ||
    typeof candidate.warranty_terms_text !== "string" ||
    !(
      candidate.warranty_duration_days === null ||
      (typeof candidate.warranty_duration_days === "number" &&
        Number.isInteger(candidate.warranty_duration_days) &&
        candidate.warranty_duration_days >= 0 &&
        candidate.warranty_duration_days <= MAX_WARRANTY_DAYS)
    ) ||
    typeof candidate.tax_configured !== "boolean" ||
    typeof candidate.tax_applied !== "boolean" ||
    typeof candidate.tax_status !== "string" ||
    typeof candidate.compliance_certified !== "boolean" ||
    typeof candidate.not_legal_guidance !== "boolean" ||
    typeof candidate.accessory_cost_method !== "string" ||
    typeof candidate.accessory_cost_policy_status !== "string" ||
    !["electronics", "general_retail"].includes(
      String(candidate.business_profile)
    ) ||
    !isRetailCapabilities(candidate.capabilities)
  ) {
    throw new Error(
      "Required shop policy fields are missing. No setting was assumed or changed."
    )
  }
  return value
}

export function isRetailCapabilities(
  value: unknown
): value is RetailCapabilities {
  return (
    isRecord(value) &&
    typeof value.device_identity === "boolean" &&
    typeof value.trade_ins === "boolean" &&
    typeof value.warranties === "boolean" &&
    typeof value.immediate_services === "boolean"
  )
}

export function capabilitiesError(
  profile: ShopSettings["business_profile"],
  capabilities: RetailCapabilities
): string | undefined {
  if (profile === "electronics" && !capabilities.device_identity) {
    return "Electronics requires device identity tracking."
  }
  if (
    !capabilities.device_identity &&
    (capabilities.trade_ins || capabilities.warranties)
  ) {
    return "Trade-ins and warranties require device identity tracking."
  }
  return undefined
}

export function requireUsers(value: UserRecord[]): UserRecord[] {
  const candidate: unknown = value
  if (
    !Array.isArray(candidate) ||
    candidate.some(
      (row) =>
        !isRecord(row) ||
        typeof row.id !== "string" ||
        typeof row.username !== "string" ||
        !["owner", "accountant", "cashier"].includes(String(row.role)) ||
        typeof row.is_active !== "boolean"
    )
  ) {
    throw new Error(
      "Required staff account fields are missing. No account was assumed or changed."
    )
  }
  return value
}

export function errorMessage(error: unknown): string {
  return error instanceof Error
    ? error.message
    : "The request could not be completed. Retry when the service is available."
}

/**
 * UTF-8 byte length, mirroring the server rule that trims the name and
 * rejects it when empty or longer than 120 bytes (`domain/settings.rs`).
 * Character counts do not match: non-ASCII names reach the limit sooner.
 */
export function shopNameByteLength(value: string): number {
  return new TextEncoder().encode(value).length
}

export function shopNameError(value: string): string | undefined {
  const trimmed = value.trim()
  if (!trimmed) return "Shop name is required."
  if (shopNameByteLength(trimmed) > 120)
    return "This shop name is too long. Please shorten it."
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

export function warrantyDaysError(value: string): string | undefined {
  const trimmed = value.trim()
  if (!trimmed) return undefined
  if (!/^\d+$/.test(trimmed)) {
    return "Warranty duration must be a whole number of days."
  }
  const days = Number(trimmed)
  if (!Number.isSafeInteger(days) || days > MAX_WARRANTY_DAYS) {
    return (
      "Warranty duration must be between 0 and " +
      MAX_WARRANTY_DAYS.toLocaleString() +
      "."
    )
  }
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
