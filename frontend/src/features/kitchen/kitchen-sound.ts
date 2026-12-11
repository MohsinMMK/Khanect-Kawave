import { useEffect, useRef } from "react"

import type { KitchenTicket } from "@/lib/types"

let audio: AudioContext | undefined

/** Two short rising notes. Silent where the browser will not play sound. */
export function playKitchenChime() {
  if (typeof AudioContext === "undefined") return
  audio ??= new AudioContext()
  const context = audio
  void context.resume().then(() => {
    for (const [index, pitch] of [660, 880].entries()) {
      const start = context.currentTime + index * 0.18
      const note = context.createOscillator()
      const volume = context.createGain()
      note.frequency.value = pitch
      volume.gain.setValueAtTime(0.0001, start)
      volume.gain.exponentialRampToValueAtTime(0.4, start + 0.02)
      volume.gain.exponentialRampToValueAtTime(0.0001, start + 0.35)
      note.connect(volume).connect(context.destination)
      note.start(start)
      note.stop(start + 0.4)
    }
  })
}

/**
 * Chimes when a ticket arrives that this screen has not shown before. The
 * first tickets it loads, and those of a station just chosen, are quiet.
 */
export function useNewTicketChime(
  tickets: readonly KitchenTicket[] | undefined,
  station: string,
  on: boolean
) {
  const seen = useRef<{ station: string; ids: Set<string> } | null>(null)
  useEffect(() => {
    if (!tickets) return
    const known = seen.current?.station === station ? seen.current : null
    const arrived = known
      ? tickets.some((ticket) => !known.ids.has(ticket.id))
      : false
    seen.current = {
      station,
      ids: new Set([
        ...(known?.ids ?? []),
        ...tickets.map((ticket) => ticket.id),
      ]),
    }
    if (arrived && on) playKitchenChime()
  }, [tickets, station, on])
}
