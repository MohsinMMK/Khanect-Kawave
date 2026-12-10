import {
  isAdjustable,
  PERMISSION_KEYS,
  jobDefault,
  type PermissionKey,
} from "@/lib/permissions"
import { jobRole } from "@/lib/jobs"
import type { Job } from "@/lib/types"

/** Capabilities everyone but the kitchen has; the owner cannot change them per person. */
const FIXED_FOR_ALL = [
  "sales_document_read",
  "sales_document_write",
  "document_export",
] as const

const FIXED_FOR_BOOKS = ["financial_export"] as const

const FIXED_FOR_OWNER = [
  "member_manage",
  "business_configure",
  "credit_override",
] as const

/**
 * The `/api/auth/me` capability list for a person in this job, mirroring the
 * server's effective set (backend `Capability::effective_for`): role
 * defaults, with optional per-person changes applied only where the owner
 * may make them. Test fixtures use it so a partial list never hides actions
 * the role allows by accident.
 */
export function roleCapabilities(
  job: Job,
  changes: Partial<Record<PermissionKey, boolean>> = {}
): string[] {
  const fixed: string[] = job === "kitchen" ? [] : [...FIXED_FOR_ALL]
  if (jobRole(job) !== "cashier") fixed.push(...FIXED_FOR_BOOKS)
  if (job === "owner") fixed.push(...FIXED_FOR_OWNER)
  const personal = PERMISSION_KEYS.filter((key) => {
    const change = changes[key]
    if (change !== undefined && isAdjustable(job, key)) return change
    return jobDefault(job, key)
  })
  return [...fixed, ...personal]
}
