import type { Role } from "@/lib/types"

export const ALL_ROLES: Role[] = ["owner", "accountant", "cashier"]
export const BOOKS_ROLES: Role[] = ["owner", "accountant"]

export function canRole(role: Role, allowed: Role[]): boolean {
  return allowed.includes(role)
}

export function isBooksRole(role: Role): boolean {
  return canRole(role, BOOKS_ROLES)
}

export function isOwner(role: Role): boolean {
  return role === "owner"
}
