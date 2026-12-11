import { useAuth } from "@/lib/auth"
import { useOrdersAreLive } from "@/lib/live-orders"
import { can } from "@/lib/permissions"
import { useState } from "react"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import {
  ArrowTurnBackwardIcon,
  ChefHatIcon,
  Tick02Icon,
} from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import { cn } from "cn"

import { DatabaseStatusChip } from "@/components/database/database-cells"
import { QueryGate } from "@/components/query-state"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  DatabaseBody,
  DatabaseCardFrame,
  DatabaseLane,
} from "@/components/ui/database"
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { WorkspaceToolbar } from "@/components/workspace-toolbar"
import { useNow } from "@/features/console/use-now"
import {
  STATION_LABELS,
  kitchenChangeText,
  ticketChanges,
  ticketHeading,
} from "@/features/sell/kitchen-ticket"
import { useIsMobile } from "@/hooks/use-mobile"
import { fetchKitchenBoard, moveKitchenTicket } from "@/lib/api"
import { keys } from "@/lib/query-keys"
import type { StatusTone } from "@/lib/status-tones"
import { toast } from "@/lib/toast"
import {
  KITCHEN_STATIONS,
  type KitchenBoard,
  type KitchenStation,
  type KitchenTicket,
} from "@/lib/types"

/** How often the screen asks for new tickets when updates do not arrive. */
const REFRESH_MS = 5_000
/** How often it still checks while they do. */
const LIVE_REFRESH_MS = 60_000
/** A new ticket waiting longer than this shows its wait in amber. */
const LATE_MINUTES = 15

type Move = "ready" | "done" | "back"

type Lane = {
  status: KitchenTicket["status"]
  label: string
  tone: StatusTone
  empty: string
}

const LANES: readonly Lane[] = [
  {
    status: "new",
    label: "To make",
    tone: "warning",
    empty: "Nothing to make.",
  },
  {
    status: "ready",
    label: "Ready",
    tone: "success",
    empty: "Nothing waiting to go out.",
  },
  {
    status: "done",
    label: "Done",
    tone: "muted",
    empty: "Nothing done yet.",
  },
]

/** A ticket only stops or changes notes: nothing new to make. */
function onlyStops(ticket: KitchenTicket) {
  return ticket.lines.every((line) => Number(line.quantity) <= 0)
}

function waited(from: string, now: number) {
  const minutes = Math.max(0, Math.floor((now - Date.parse(from)) / 60_000))
  if (minutes < 1) return { text: "Just now", minutes }
  if (minutes < 60) return { text: `${minutes} min`, minutes }
  const hours = Math.floor(minutes / 60)
  const rest = minutes % 60
  return { text: rest ? `${hours} h ${rest} min` : `${hours} h`, minutes }
}

/**
 * The kitchen screen (table service, 0121): every ticket a send or sale
 * made, by station, in three lanes. A cook marks a ticket Ready, the
 * server marks it Served, and either can step it back. A ticket that only
 * stops items or changes a note is acknowledged with Got it. New tickets
 * arrive by themselves (`useLiveOrders`), or are asked for every few seconds.
 */
export function KitchenScreen({
  station,
  onStationChange,
}: {
  station: KitchenStation | undefined
  onStationChange: (station: KitchenStation | undefined) => void
}) {
  const { user } = useAuth()
  const canMove = can(user, "kitchen_update")
  const isMobile = useIsMobile()
  const queryClient = useQueryClient()
  const now = useNow(30_000)
  const live = useOrdersAreLive()
  const board = useQuery({
    queryKey: [...keys.kitchen, station ?? "all"],
    queryFn: () => fetchKitchenBoard(station),
    refetchInterval: live ? LIVE_REFRESH_MS : REFRESH_MS,
  })
  const [moving, setMoving] = useState<string | null>(null)
  const move = useMutation({
    mutationFn: ({ ticket, to }: { ticket: KitchenTicket; to: Move }) =>
      moveKitchenTicket(ticket.id, { from: ticket.status, to }),
    onMutate: ({ ticket }) => setMoving(ticket.id),
    onError: (error) =>
      toast.error(
        error instanceof Error ? error.message : "The ticket did not move."
      ),
    onSettled: async () => {
      setMoving(null)
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: keys.kitchen }),
        queryClient.invalidateQueries({ queryKey: keys.posHeldCarts }),
      ])
    },
  })

  const stationSwitch = (
    <TabsList variant={isMobile ? "scroll" : "toolbar"} aria-label="Stations">
      <TabsTrigger value="all">All</TabsTrigger>
      {KITCHEN_STATIONS.map((value) => (
        <TabsTrigger key={value} value={value}>
          {STATION_LABELS[value]}
        </TabsTrigger>
      ))}
    </TabsList>
  )

  return (
    <Tabs
      value={station ?? "all"}
      onValueChange={(value) =>
        onStationChange(value === "all" ? undefined : (value as KitchenStation))
      }
      className="min-w-0"
    >
      <WorkspaceToolbar
        titleBand
        title="Kitchen"
        titleIcon={ChefHatIcon}
        view={isMobile ? stationSwitch : undefined}
        actions={isMobile ? undefined : stationSwitch}
      />
      <QueryGate
        isPending={board.isPending}
        error={board.data ? null : board.error}
        onRetry={() => void board.refetch()}
        isRetrying={board.isFetching}
        errorTitle="Could not load the kitchen tickets"
      >
        {board.data ? (
          <KitchenLanes
            board={board.data}
            showStation={!station}
            now={now}
            moving={moving}
            onMove={
              canMove ? (ticket, to) => move.mutate({ ticket, to }) : undefined
            }
          />
        ) : null}
      </QueryGate>
    </Tabs>
  )
}

function KitchenLanes({
  board,
  showStation,
  now,
  moving,
  onMove,
}: {
  board: KitchenBoard
  showStation: boolean
  now: number
  moving: string | null
  /** Absent when this person only watches the tickets. */
  onMove?: (ticket: KitchenTicket, to: Move) => void
}) {
  return (
    <DatabaseBody>
      <div
        role="group"
        aria-label="Kitchen tickets"
        className="flex flex-col gap-3 md:flex-row md:items-start"
      >
        {LANES.map((lane) => {
          const tickets = (
            lane.status === "done" ? board.done : board.open
          ).filter((ticket) => ticket.status === lane.status)
          return (
            <DatabaseLane
              key={lane.status}
              aria-label={lane.label}
              className="w-full md:w-auto md:min-w-0 md:flex-1"
            >
              <header className="flex h-8 items-center gap-2 px-1 text-sm">
                <DatabaseStatusChip tone={lane.tone}>
                  {lane.label}
                </DatabaseStatusChip>
                <span className="text-muted-foreground tabular-nums">
                  {tickets.length}
                </span>
              </header>
              {tickets.length ? (
                tickets.map((ticket) => (
                  <TicketCard
                    key={ticket.id}
                    ticket={ticket}
                    showStation={showStation}
                    now={now}
                    pending={moving === ticket.id}
                    onMove={onMove ? (to) => onMove(ticket, to) : undefined}
                  />
                ))
              ) : (
                <p className="px-1 pb-1 text-xs text-muted-foreground">
                  {lane.empty}
                </p>
              )}
            </DatabaseLane>
          )
        })}
      </div>
    </DatabaseBody>
  )
}

function TicketCard({
  ticket,
  showStation,
  now,
  pending,
  onMove,
}: {
  ticket: KitchenTicket
  showStation: boolean
  now: number
  pending: boolean
  onMove?: (to: Move) => void
}) {
  const heading = ticketHeading(ticket) || "Counter order"
  const wait = waited(ticket.created_at, now)
  const late = ticket.status === "new" && wait.minutes >= LATE_MINUTES
  const stops = onlyStops(ticket)
  return (
    <DatabaseCardFrame
      muted={ticket.status === "done"}
      aria-label={`${STATION_LABELS[ticket.station]}: ${heading}`}
    >
      <div className="flex flex-col gap-2 p-3">
        <header className="flex min-w-0 flex-col gap-1">
          <div className="flex min-w-0 items-center gap-2">
            <bdi dir="auto" className="min-w-0 truncate text-sm font-medium">
              {heading}
            </bdi>
            {showStation ? (
              <Badge variant="outline" className="ms-auto shrink-0">
                {STATION_LABELS[ticket.station]}
              </Badge>
            ) : null}
          </div>
          <p className="truncate text-xs text-muted-foreground">
            <span
              className={cn(
                "tabular-nums",
                late && "font-medium text-warning-foreground"
              )}
            >
              {wait.text}
            </span>
            {" · "}
            <bdi>{ticket.created_by_name}</bdi>
          </p>
        </header>
        <ul className="flex flex-col gap-2">
          {ticketChanges(ticket).map((change) => (
            <li
              key={change.key}
              className={cn(
                "flex min-w-0 flex-col text-sm",
                change.quantity < 0 && "text-destructive-foreground"
              )}
            >
              <span className="flex min-w-0 gap-2">
                <span className="shrink-0 font-medium tabular-nums">
                  {kitchenChangeText(change)}
                </span>
                <bdi dir="auto" className="min-w-0 break-words">
                  {change.label}
                </bdi>
              </span>
              {change.localLabel ? (
                <bdi dir="auto" className="text-muted-foreground">
                  {change.localLabel}
                </bdi>
              ) : null}
              {change.options ? (
                <span className="text-xs">{change.options}</span>
              ) : null}
              {change.note ? (
                <bdi dir="auto" className="text-xs text-muted-foreground">
                  {change.note}
                </bdi>
              ) : null}
            </li>
          ))}
        </ul>
        {onMove ? (
          <TicketActions
            ticket={ticket}
            stops={stops}
            pending={pending}
            heading={heading}
            onMove={onMove}
          />
        ) : null}
      </div>
    </DatabaseCardFrame>
  )
}

function TicketActions({
  ticket,
  stops,
  pending,
  heading,
  onMove,
}: {
  ticket: KitchenTicket
  stops: boolean
  pending: boolean
  heading: string
  onMove: (to: Move) => void
}) {
  const back = (
    <Button
      type="button"
      variant="ghost"
      size="sm"
      disabled={pending}
      aria-label={`Undo ${heading}`}
      onClick={() => onMove("back")}
    >
      <HugeiconsIcon icon={ArrowTurnBackwardIcon} aria-hidden="true" />
      Undo
    </Button>
  )
  if (ticket.status === "done") return <div className="flex">{back}</div>
  if (ticket.status === "ready")
    return (
      <div className="flex items-center gap-2">
        <Button
          type="button"
          size="sm"
          className="flex-1"
          disabled={pending}
          aria-label={`Served ${heading}`}
          onClick={() => onMove("done")}
        >
          <HugeiconsIcon icon={Tick02Icon} aria-hidden="true" />
          Served
        </Button>
        {back}
      </div>
    )
  return (
    <Button
      type="button"
      size="sm"
      variant={stops ? "outline" : "default"}
      disabled={pending}
      aria-label={`${stops ? "Got it" : "Ready"}: ${heading}`}
      onClick={() => onMove(stops ? "done" : "ready")}
    >
      <HugeiconsIcon icon={Tick02Icon} aria-hidden="true" />
      {stops ? "Got it" : "Ready"}
    </Button>
  )
}
