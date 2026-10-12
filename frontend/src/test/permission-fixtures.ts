import {
  isAdjustable,
  PERMISSION_KEYS,
  roleDefault,
  type PermissionKey,
} from "@/lib/permissions"
import type { Role } from "@/lib/types"

/** Capabilities every role has; the owner cannot change them per person. */
const FIXED_FOR_ALL = [
  "sales_document_read",
  "sales_document_write",
  "sales_document_issue",
  "document_export",
] as const

const FIXED_FOR_BOOKS = ["financial_export"] as const

const FIXED_FOR_OWNER = [
  "member_manage",
  "business_configure",
  "credit_override",
] as const

/**
 * The `/api/auth/me` capability list for a person in `role`, mirroring the
 * server's effective set (backend `Capability::effective_for`): role
 * defaults, with optional per-person changes applied only where the owner
 * may make them. Test fixtures use it so a partial list never hides actions
 * the role allows by accident.
 */
export function roleCapabilities(
  role: Role,
  changes: Partial<Record<PermissionKey, boolean>> = {}
): string[] {
  const fixed: string[] = [...FIXED_FOR_ALL]
  if (role !== "cashier") fixed.push(...FIXED_FOR_BOOKS)
  if (role === "owner") fixed.push(...FIXED_FOR_OWNER)
  const personal = PERMISSION_KEYS.filter((key) => {
    const change = changes[key]
    if (change !== undefined && isAdjustable(role, key)) return change
    return roleDefault(role, key)
  })
  return [...fixed, ...personal]
}
