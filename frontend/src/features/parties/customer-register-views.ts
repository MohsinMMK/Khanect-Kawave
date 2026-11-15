import type { CustomerBalance } from "@/lib/types"

/** A customer's balance state in words: Overdue, Owes or Settled. */
export function customerBalanceLabel(state: CustomerBalance): string {
  if (state === "overdue") return "Overdue"
  if (state === "owing") return "Owes"
  return "Settled"
}

/** Up to two letters for the identity tile: first letters of the first two words. */
export function customerInitials(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean)
  return words
    .slice(0, 2)
    .map((word) => Array.from(word)[0] ?? "")
    .join("")
    .toLocaleUpperCase()
}
