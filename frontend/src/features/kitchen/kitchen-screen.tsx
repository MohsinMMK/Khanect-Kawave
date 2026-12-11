import { useAuth } from "@/lib/auth"
import { useOrdersAreLive } from "@/lib/live-orders"
import { can } from "@/lib/permissions"
import { useState } from "react"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import {
  ArrowTurnBackwardIcon,
  ChefHatIcon,
  SummationCircleIcon,
  Tick02Icon,
  VolumeHighIcon,
} from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import { cn } from "cn"

import { DatabaseStatusChip } from "@/components/database/database-cells"
import { QueryGate } from "@/components/query-state"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import {
  DatabaseBody,
  DatabaseCardFrame,
  DatabaseLane,
} from "@/components/ui/database"
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Toggle } from "@/components/ui/toggle"
import { WorkspaceToolbar } from "@/components/workspace-toolbar"
import { useNow } from "@/features/console/use-now"
import {
  STATION_LABELS,
  formatQuantity,
  kitchenChangeText,
  ticketChanges,
  ticketHeading,
  ticketMovedTo,
} from "@/features/sell/kitchen-ticket"
import { useDeviceSwitch } from "@/hooks/use-device-switch"
import { useIsMobile } from "@/hooks/use-mobile"
import {
  fetchKitchenBoard,
  moveKitchenTicket,
  tickKitchenLine,
} from "@/lib/api"
import { keys } from "@/lib/query-keys"
import type { StatusTone } from "@/lib/status-tones"
import { toast } from "@/lib/toast"
import { waited } from "@/lib/waited"
import {
  KITCHEN_STATIONS,
  type KitchenBoard,
  type KitchenStation,
  type KitchenTicket,
} from "@/lib/types"

import { playKitchenChime, useNewTicketChime } from "./kitchen-sound"
import { totalsToMake } from "./kitchen-totals"

/** How often the screen asks for new tickets when updates do not arrive. */
const REFRESH_MS = 5_000
/** How often it still checks while they do. */
const LIVE_REFRESH_MS = 60_000
/** A new ticket waiting longer than this shows its wait in amber. */
const LATE_MINUTES = 15

type Move = "ready" | "done" | "back"
type Tick = { ticket: KitchenTicket; position: number; ticked: boolean }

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
  const [sound, setSound] = useDeviceSwitch("kitchen-sound")
  const [totals, setTotals] = useDeviceSwitch("kitchen-totals")
  useNewTicketChime(board.data?.open, station ?? "all", sound)
  const tick = useMutation({
    mutationFn: ({ ticket, position, ticked }: Tick) =>
      tickKitchenLine(ticket.id, { position, ticked }),
    // A tick shows at once and is undone if the server refuses it.
    onMutate: async ({ ticket, position, ticked }) => {
      await queryClient.cancelQueries({ queryKey: keys.kitchen })
      queryClient.setQueriesData<KitchenBoard>(
        { queryKey: keys.kitchen },
        (current) =>
          current && {
            ...current,
            open: current.open.map((each) =>
              each.id === ticket.id
                ? {
                    ...each,
                    lines: each.lines.map((line) =>
                      line.position === position ? { ...line, ticked } : line
                    ),
                  }
                : each
            ),
          }
      )
    },
    onError: (error) =>
      toast.error(
        error instanceof Error ? error.message : "The item was not ticked."
      ),
    onSettled: () => queryClient.invalidateQueries({ queryKey: keys.kitchen }),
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

  const switches = (
    <>
      <Toggle
        variant="outline"
        size="sm"
        pressed={totals}
        onPressedChange={setTotals}
        aria-label="Totals to make"
        title="Totals to make"
      >
        <HugeiconsIcon icon={SummationCircleIcon} aria-hidden="true" />
      </Toggle>
      <Toggle
        variant="outline"
        size="sm"
        pressed={sound}
        onPressedChange={(next) => {
          setSound(next)
          if (next) playKitchenChime()
        }}
        aria-label="Sound for new tickets"
        title="Sound for new tickets"
      >
        <HugeiconsIcon icon={VolumeHighIcon} aria-hidden="true" />
      </Toggle>
    </>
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
        actions={
          <>
            {isMobile ? null : stationSwitch}
            {switches}
          </>
        }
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
            showTotals={totals}
            onTick={canMove ? (next) => tick.mutate(next) : undefined}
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
  showTotals,
  onTick,
  onMove,
}: {
  board: KitchenBoard
  showStation: boolean
  now: number
  moving: string | null
  showTotals: boolean
  onTick?: (tick: Tick) => void
  /** Absent when this person only watches the tickets. */
  onMove?: (ticket: KitchenTicket, to: Move) => void
}) {
  return (
    <DatabaseBody>
      {showTotals ? <Totals tickets={board.open} /> : null}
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
                    onTick={onTick}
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

function Totals({ tickets }: { tickets: readonly KitchenTicket[] }) {
  const totals = totalsToMake(tickets)
  return (
    <section aria-label="Totals to make" className="pb-3">
      {totals.length ? (
        <ul className="flex flex-wrap gap-x-4 gap-y-2 text-sm">
          {totals.map((total) => (
            <li key={total.key} className="flex min-w-0 gap-2">
              <span className="shrink-0 font-medium tabular-nums">
                {formatQuantity(total.quantity)} ×
              </span>
              <span className="min-w-0 break-words">
                <bdi dir="auto">{total.label}</bdi>
                {total.localLabel ? (
                  <>
                    {" "}
                    <bdi dir="auto" className="text-muted-foreground">
                      {total.localLabel}
                    </bdi>
                  </>
                ) : null}
                {total.options ? (
                  <span className="text-muted-foreground">
                    {" · "}
                    {total.options}
                  </span>
                ) : null}
              </span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-xs text-muted-foreground">Nothing to make.</p>
      )}
    </section>
  )
}

function TicketCard({
  ticket,
  showStation,
  now,
  pending,
  onTick,
  onMove,
}: {
  ticket: KitchenTicket
  showStation: boolean
  now: number
  pending: boolean
  onTick?: (tick: Tick) => void
  onMove?: (to: Move) => void
}) {
  const heading = ticketHeading(ticket) || "Counter order"
  const wait = waited(ticket.created_at, now)
  const late = ticket.status === "new" && wait.minutes >= LATE_MINUTES
  const stops = onlyStops(ticket)
  const movedTo = ticketMovedTo(ticket)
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
          {movedTo ? (
            <p className="text-xs font-medium text-warning-foreground">
              Now <bdi>{movedTo}</bdi>
            </p>
          ) : null}
        </header>
        <ul className="flex flex-col gap-2">
          {ticketChanges(ticket).map((change, index) => {
            const line = ticket.lines[index]
            const toMake = ticket.status === "new" && change.quantity > 0
            const ticked = toMake && Boolean(line?.ticked)
            const words = (
              <span
                className={cn(
                  "flex min-w-0 flex-1 flex-col text-sm",
                  change.quantity < 0 && "text-destructive-foreground",
                  ticked && "text-muted-foreground line-through"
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
              </span>
            )
            return (
              <li key={change.key}>
                {onTick && toMake && line ? (
                  <label className="flex cursor-pointer items-start gap-2">
                    <Checkbox
                      className="mt-0.5"
                      checked={ticked}
                      onCheckedChange={(next) =>
                        onTick({
                          ticket,
                          position: line.position,
                          ticked: next,
                        })
                      }
                    />
                    {words}
                  </label>
                ) : (
                  words
                )}
              </li>
            )
          })}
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
