import type { KitchenTicket } from "@/lib/types"

export type KitchenTotal = {
  key: string
  label: string
  localLabel: string | null
  options: string
  quantity: number
}

/**
 * How many of each item are still to make: what open tickets ask for, less
 * what they stop and what is ticked. The most first.
 */
export function totalsToMake(
  tickets: readonly KitchenTicket[]
): KitchenTotal[] {
  const totals = new Map<string, KitchenTotal>()
  for (const ticket of tickets) {
    if (ticket.status !== "new") continue
    for (const line of ticket.lines) {
      const quantity = Number(line.quantity)
      if (line.ticked || !quantity) continue
      const key = JSON.stringify([line.label, line.options])
      const total = totals.get(key)
      if (total) total.quantity += quantity
      else
        totals.set(key, {
          key,
          label: line.label,
          localLabel: line.local_label,
          options: line.options,
          quantity,
        })
    }
  }
  return [...totals.values()]
    .map((total) => ({
      ...total,
      quantity: Math.round(total.quantity * 1000) / 1000,
    }))
    .filter((total) => total.quantity > 0)
    .sort((a, b) => b.quantity - a.quantity || a.label.localeCompare(b.label))
}
