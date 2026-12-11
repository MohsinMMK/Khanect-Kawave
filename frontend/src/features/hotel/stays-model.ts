import type { Stay } from "@/lib/types"

const DAY_MS = 86_400_000
const at = (date: string) => Date.parse(`${date}T00:00:00Z`)

/** Business dates have no time zone, so day sums use UTC. */
export function addDays(date: string, days: number): string {
  return new Date(at(date) + days * DAY_MS).toISOString().slice(0, 10)
}

export function nightsBetween(from: string, to: string): number {
  return Math.round((at(to) - at(from)) / DAY_MS)
}

/** The first night the room is free again: a guest still here holds tonight. */
export function freeFrom(stay: Stay, today: string): string {
  return stay.status === "in_house" && stay.departs_on <= today
    ? addDays(today, 1)
    : stay.departs_on
}

export type DeskLane = "arriving" | "leaving" | "staying" | "to_pay"

/** Where a stay stands on the Front desk today, or null for neither. */
export function deskLane(stay: Stay, today: string): DeskLane | null {
  if (stay.status === "booked")
    return stay.arrives_on <= today ? "arriving" : null
  if (stay.status === "in_house")
    return stay.departs_on <= today ? "leaving" : "staying"
  return stay.status === "checked_out" && stay.open_bill_id ? "to_pay" : null
}

export type CalendarCell =
  | { kind: "free"; date: string }
  | { kind: "stay"; stay: Stay; from: string; nights: number }

/** One room's row: each free night alone, and each stay across its nights. */
export function roomRow(
  stays: readonly Stay[],
  from: string,
  days: number,
  today: string
): CalendarCell[] {
  const end = addDays(from, days)
  const taken = stays
    .filter((stay) =>
      ["booked", "in_house", "checked_out"].includes(stay.status)
    )
    .sort((a, b) => a.arrives_on.localeCompare(b.arrives_on))
  const cells: CalendarCell[] = []
  for (let date = from; date < end;) {
    const day = date
    const stay = taken.find(
      (each) => each.arrives_on <= day && freeFrom(each, today) > day
    )
    if (!stay) {
      cells.push({ kind: "free", date: day })
      date = addDays(day, 1)
      continue
    }
    const until = freeFrom(stay, today)
    const next = until < end ? until : end
    cells.push({
      kind: "stay",
      stay,
      from: day,
      nights: nightsBetween(day, next),
    })
    date = next
  }
  return cells
}
