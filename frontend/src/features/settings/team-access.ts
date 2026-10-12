import type { MessageKey } from "@/lib/i18n/i18n"
import {
  PERMISSIONS,
  isAdjustable,
  isPermissionKey,
  roleDefault,
  type PermissionKey,
} from "@/lib/permissions"
import type { BusinessRole } from "@/lib/business-access"
import type { Role } from "@/lib/types"

/**
 * Plain data helpers for Team access, shared by legacy and managed Team and
 * the permissions sheet. Components live in staff-permissions-sheet.tsx.
 */

export const ROLE_LABELS: Readonly<Record<Role, MessageKey>> = {
  owner: "shell.role.owner",
  accountant: "shell.role.accountant",
  cashier: "shell.role.cashier",
}

export const ROLE_DESCRIPTIONS: Readonly<Record<Role, MessageKey>> = {
  owner: "settings.team.role.owner.description",
  accountant: "settings.team.role.accountant.description",
  cashier: "settings.team.role.cashier.description",
}

/** A person's task state, reported so Settings can guard leaving the page. */
export type TeamTaskState = Readonly<{ dirty: boolean; locked: boolean }>

/** Managed admins sign in as owners; the interface calls them Owner. */
export function businessRoleToRole(role: BusinessRole): Role {
  return role === "admin" ? "owner" : role
}

/** Up to two initials for an avatar; works for Arabic and Latin names. */
export function personInitials(name: string): string {
  const words = name
    .replace(/@.*$/, "")
    .split(/[\s._-]+/)
    .filter(Boolean)
  const letters = words
    .slice(0, 2)
    .map((word) => Array.from(word)[0] ?? "")
    .join("")
  return letters.toLocaleUpperCase() || "?"
}

export type PermissionEntry = {
  allowed: boolean
  default: boolean
  adjustable: boolean
}

/** The server's view of one person's permissions. */
export type PermissionSnapshot = {
  role: Role
  version: number
  entries: Readonly<Record<PermissionKey, PermissionEntry>>
}

/** Who the permissions sheet is about, as the team list read them. */
export type PermissionTarget = {
  id: string
  name: string
  email?: string
  role: Role
  permissions?: unknown
  permissions_version?: unknown
}

/** The body the sheet sends, without the password (added per attempt). */
export type PermissionsCommand = Readonly<{
  overrides: Readonly<Record<string, boolean>>
  expected_permissions_version: number
}>

export function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === "object" && !Array.isArray(value))
}

function validVersion(value: unknown): value is number {
  return (
    typeof value === "number" &&
    Number.isSafeInteger(value) &&
    value > 0 &&
    value <= 2147483647
  )
}

export function roleDefaults(
  role: Role
): Record<PermissionKey, PermissionEntry> {
  const entries = {} as Record<PermissionKey, PermissionEntry>
  for (const definition of PERMISSIONS) {
    const value = roleDefault(role, definition.key)
    entries[definition.key] = {
      allowed: value,
      default: value,
      adjustable: isAdjustable(role, definition.key),
    }
  }
  return entries
}

/**
 * Reads `permissions` + `permissions_version` from a team row. Returns null
 * when the server did not send them (an older server) or sent something
 * malformed; the sheet then shows the role defaults read-only. Unknown keys
 * are ignored; a missing key keeps its role default.
 */
export function readStaffPermissions(
  role: Role,
  permissions: unknown,
  version: unknown
): PermissionSnapshot | null {
  if (!Array.isArray(permissions) || !validVersion(version)) return null
  const entries = roleDefaults(role)
  for (const item of permissions) {
    if (
      !isRecord(item) ||
      typeof item.key !== "string" ||
      typeof item.allowed !== "boolean" ||
      typeof item.default !== "boolean" ||
      typeof item.adjustable !== "boolean"
    )
      return null
    if (!isPermissionKey(item.key)) continue
    entries[item.key] = {
      allowed: item.allowed,
      default: item.default,
      adjustable: role !== "owner" && item.adjustable,
    }
  }
  return { role, version, entries }
}

/** Only adjustable differences from the role default are sent. */
export function permissionOverrides(
  snapshot: PermissionSnapshot,
  draft: Readonly<Record<PermissionKey, boolean>>
): Record<string, boolean> {
  const overrides: Record<string, boolean> = {}
  for (const definition of PERMISSIONS) {
    const entry = snapshot.entries[definition.key]
    if (entry.adjustable && draft[definition.key] !== entry.default)
      overrides[definition.key] = draft[definition.key]
  }
  return overrides
}
