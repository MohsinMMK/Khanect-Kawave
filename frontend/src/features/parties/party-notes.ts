import { useQuery } from "@tanstack/react-query"

import { fetchPartyNotes } from "@/lib/api"
import { utcToQatarWall } from "@/lib/qatar"
import { keys } from "@/lib/query-keys"
import type { PartyNote } from "@/lib/types"

/** Today's date in Qatar (YYYY-MM-DD), the day follow-ups fall due on. */
export function qatarToday(now: Date = new Date()): string {
  return utcToQatarWall(now).slice(0, 10)
}

export type FollowUpState = "overdue" | "today" | "upcoming" | "done"

export function followUpState(
  note: Pick<PartyNote, "follow_up_on" | "done_at">,
  today: string
): FollowUpState | undefined {
  if (!note.follow_up_on) return undefined
  if (note.done_at) return "done"
  if (note.follow_up_on < today) return "overdue"
  return note.follow_up_on === today ? "today" : "upcoming"
}

/** Follow-ups not yet done, soonest first. */
export function openFollowUps(notes: PartyNote[]): PartyNote[] {
  return notes
    .filter((note) => note.follow_up_on && !note.done_at)
    .sort((a, b) => (a.follow_up_on ?? "").localeCompare(b.follow_up_on ?? ""))
}

/** Notes for one customer or supplier; the sheet header and tabs share this query. */
export function usePartyNotes(partyId: string) {
  return useQuery({
    queryKey: keys.partyNotes(partyId),
    queryFn: () => fetchPartyNotes(partyId),
  })
}
