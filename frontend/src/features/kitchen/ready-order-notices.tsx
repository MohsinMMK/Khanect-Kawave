import { useEffect, useRef } from "react"
import { useNavigate } from "@tanstack/react-router"

import {
  STATION_LABELS,
  ticketHeading,
  ticketMovedTo,
} from "@/features/sell/kitchen-ticket"
import { useOpenTickets } from "@/lib/ready-orders"
import { toast } from "@/lib/toast"

/**
 * Tells a waiter or cashier, on whatever page they are, that the kitchen has
 * an order ready. Quiet on the kitchen screen, which shows it already, and
 * for what was ready when they arrived.
 */
export function ReadyOrderNotices({ pathname }: { pathname: string }) {
  const navigate = useNavigate()
  const open = useOpenTickets(true)
  const ready = useRef<Set<string> | null>(null)
  useEffect(() => {
    if (!open) return
    const now = open.filter((ticket) => ticket.status === "ready")
    const before = ready.current
    ready.current = new Set(now.map((ticket) => ticket.id))
    if (!before || pathname === "/kitchen") return
    for (const ticket of now) {
      if (before.has(ticket.id)) continue
      toast.success(
        `Ready: ${ticketMovedTo(ticket) || ticketHeading(ticket) || "Counter order"}`,
        {
          id: `ready-${ticket.id}`,
          description: STATION_LABELS[ticket.station],
          duration: 15_000,
          action: {
            label: "Show",
            onClick: () => void navigate({ to: "/kitchen" }),
          },
        }
      )
    }
  }, [open, pathname, navigate])
  return null
}
