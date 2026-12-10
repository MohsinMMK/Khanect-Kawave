import { jobRole } from "@/lib/jobs"
import type { Job, Role } from "@/lib/types"

export const ALL_ROLES: Role[] = ["owner", "accountant", "cashier"]
export const BOOKS_ROLES: Role[] = ["owner", "accountant"]

export function canRole(role: Job, allowed: Role[]): boolean {
  return allowed.includes(jobRole(role))
}

export function isBooksRole(role: Job): boolean {
  return canRole(role, BOOKS_ROLES)
}

export function isOwner(role: Role): boolean {
  return role === "owner"
}
