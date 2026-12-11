import { useState } from "react"
import {
  ArrowLeft01Icon,
  ArrowRight01Icon,
  BedDoubleIcon,
} from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import { useQuery } from "@tanstack/react-query"

import { CompactEmpty } from "@/components/compact-empty"
import { DatabaseStatusChip } from "@/components/database/database-cells"
import { QueryGate } from "@/components/query-state"
import { Button } from "@/components/ui/button"
import {
  DatabaseBody,
  DatabaseCardButton,
  DatabaseCardFrame,
  DatabaseLane,
} from "@/components/ui/database"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { WorkspaceToolbar } from "@/components/workspace-toolbar"
import { useIsMobile } from "@/hooks/use-mobile"
import { fetchRooms, fetchStays } from "@/lib/api"
import { useShop } from "@/lib/business-type"
import { keys } from "@/lib/query-keys"
import { formatBusinessDate, shopToday } from "@/lib/shop-time"
import type { StatusTone } from "@/lib/status-tones"
import type { Room, Stay } from "@/lib/types"

import { StaySheet, type StayDraftStart } from "./stay-sheet"
import {
  addDays,
  deskLane,
  nightsBetween,
  roomRow,
  type DeskLane,
} from "./stays-model"

export type FrontDeskView = "today" | "calendar"

const CALENDAR_DAYS = 14
/** How often the page asks again when nobody tells it of a change. */
const REFRESH_MS = 60_000

const LANES: readonly {
  id: DeskLane
  label: string
  tone: StatusTone
  empty: string
}[] = [
  { id: "arriving", label: "Arriving", tone: "warning", empty: "No arrivals." },
  { id: "leaving", label: "Leaving", tone: "warning", empty: "No departures." },
  { id: "staying", label: "Staying", tone: "success", empty: "No guests." },
  { id: "to_pay", label: "To pay", tone: "muted", empty: "Nothing to pay." },
]

const STATUS_WORDS: Readonly<Record<Stay["status"], string>> = {
  booked: "Booked",
  in_house: "In house",
  checked_out: "Checked out",
  cancelled: "Cancelled",
  no_show: "Did not come",
}

/**
 * The Front desk (0135): today's arrivals, departures and guests, and which
 * room is taken on which night. A stay opens in a sheet, where it is booked,
 * changed, checked in and out.
 */
export function FrontDeskScreen({
  view,
  onViewChange,
}: {
  view: FrontDeskView
  onViewChange: (view: FrontDeskView) => void
}) {
  const { features, pending } = useShop()
  const on = features.rooms
  const isMobile = useIsMobile()
  const [from, setFrom] = useState<string | null>(null)
  const start = view === "calendar" ? (from ?? shopToday()) : shopToday()
  const end = addDays(start, CALENDAR_DAYS)
  const stays = useQuery({
    queryKey: [...keys.stays, start, end],
    queryFn: () => fetchStays(start, end),
    refetchInterval: REFRESH_MS,
    enabled: on,
  })
  const rooms = useQuery({
    queryKey: keys.rooms,
    queryFn: fetchRooms,
    enabled: on,
  })
  const [editing, setEditing] = useState<{
    session: number
    start: StayDraftStart
  } | null>(null)
  const [sheetOpen, setSheetOpen] = useState(false)
  function open(next: StayDraftStart) {
    setEditing((current) => ({
      session: (current?.session ?? 0) + 1,
      start: next,
    }))
    setSheetOpen(true)
  }

  const list = rooms.data?.rooms ?? []
  const today = stays.data?.today ?? shopToday()
  const views = (
    <TabsList variant={isMobile ? "scroll" : "toolbar"} aria-label="View">
      <TabsTrigger value="today">Today</TabsTrigger>
      <TabsTrigger value="calendar">Rooms</TabsTrigger>
    </TabsList>
  )
  return (
    <Tabs
      value={view}
      onValueChange={(value) => onViewChange(value as FrontDeskView)}
      className="min-w-0"
    >
      <WorkspaceToolbar
        titleBand
        title="Front desk"
        titleIcon={BedDoubleIcon}
        view={isMobile && on ? views : undefined}
        actions={isMobile || !on ? undefined : views}
        primaryAction={
          on && list.length
            ? {
                label: "New booking",
                shortLabel: "Book",
                onClick: () => open({ arrives: today }),
              }
            : undefined
        }
      />
      {!on && !pending ? (
        <CompactEmpty>
          This shop does not let rooms. Turn on Rooms and guests in Settings ›
          Features.
        </CompactEmpty>
      ) : (
        <QueryGate
          isPending={stays.isPending || rooms.isPending}
          error={(stays.data ? null : stays.error) ?? rooms.error}
          onRetry={() => {
            void stays.refetch()
            void rooms.refetch()
          }}
          isRetrying={stays.isFetching || rooms.isFetching}
          errorTitle="Could not load the front desk"
        >
          <DatabaseBody>
            {!list.length ? (
              <CompactEmpty>
                No rooms yet. Add them in Settings › Rooms.
              </CompactEmpty>
            ) : view === "calendar" ? (
              <RoomCalendar
                rooms={list}
                stays={stays.data?.stays ?? []}
                from={start}
                today={today}
                onMove={(days) =>
                  setFrom(days === 0 ? null : addDays(start, days))
                }
                onOpen={open}
              />
            ) : (
              <Today
                stays={stays.data?.stays ?? []}
                rooms={list}
                today={today}
                onOpen={open}
              />
            )}
          </DatabaseBody>
        </QueryGate>
      )}
      {editing ? (
        <StaySheet
          key={editing.session}
          open={sheetOpen}
          onOpenChange={setSheetOpen}
          start={editing.start}
          rooms={list}
          today={today}
        />
      ) : null}
    </Tabs>
  )
}

function Today({
  stays,
  rooms,
  today,
  onOpen,
}: {
  stays: readonly Stay[]
  rooms: readonly Room[]
  today: string
  onOpen: (start: StayDraftStart) => void
}) {
  return (
    <div
      role="group"
      aria-label="Today"
      className="flex flex-col gap-3 md:flex-row md:items-start"
    >
      {LANES.map((lane) => {
        const here = stays.filter((stay) => deskLane(stay, today) === lane.id)
        return (
          <DatabaseLane
            key={lane.id}
            aria-label={lane.label}
            className="w-full md:w-auto md:min-w-0 md:flex-1"
          >
            <header className="flex h-8 items-center gap-2 px-1 text-sm">
              <DatabaseStatusChip tone={lane.tone}>
                {lane.label}
              </DatabaseStatusChip>
              <span className="text-muted-foreground tabular-nums">
                {here.length}
              </span>
            </header>
            {here.length ? (
              here.map((stay) => {
                const room = rooms.find(({ id }) => id === stay.room_id)
                const notReady =
                  lane.id === "arriving" && room?.housekeeping !== "clean"
                return (
                  <DatabaseCardFrame
                    key={stay.id}
                    aria-label={`${stay.room_label}: ${stay.guest_name}`}
                  >
                    <DatabaseCardButton onClick={() => onOpen({ stay })}>
                      <span className="flex min-w-0 items-center gap-2 text-sm">
                        <bdi
                          dir="auto"
                          className="min-w-0 truncate font-medium"
                        >
                          {stay.guest_name}
                        </bdi>
                        <bdi className="ms-auto shrink-0 font-medium">
                          {stay.room_label}
                        </bdi>
                      </span>
                      <span className="text-xs text-muted-foreground">
                        <bdi>{stayDates(stay)}</bdi>
                      </span>
                      {notReady ? (
                        <span>
                          <DatabaseStatusChip tone="warning">
                            {room?.housekeeping === "out_of_use"
                              ? "Room out of use"
                              : "Room not clean"}
                          </DatabaseStatusChip>
                        </span>
                      ) : null}
                    </DatabaseCardButton>
                  </DatabaseCardFrame>
                )
              })
            ) : (
              <p className="px-1 pb-1 text-xs text-muted-foreground">
                {lane.empty}
              </p>
            )}
          </DatabaseLane>
        )
      })}
    </div>
  )
}

function stayDates(stay: Stay): string {
  const nights = nightsBetween(stay.arrives_on, stay.departs_on)
  return `${formatBusinessDate(stay.arrives_on)} – ${formatBusinessDate(stay.departs_on)} · ${nights} ${nights === 1 ? "night" : "nights"}`
}

/** Every room's nights, two weeks at a time. A free night starts a booking. */
function RoomCalendar({
  rooms,
  stays,
  from,
  today,
  onMove,
  onOpen,
}: {
  rooms: readonly Room[]
  stays: readonly Stay[]
  from: string
  today: string
  /** Zero goes back to today. */
  onMove: (days: number) => void
  onOpen: (start: StayDraftStart) => void
}) {
  const days = Array.from({ length: CALENDAR_DAYS }, (_, day) =>
    addDays(from, day)
  )
  return (
    <div className="flex min-w-0 flex-col gap-3">
      <div className="flex items-center gap-1">
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          aria-label="Earlier"
          onClick={() => onMove(-7)}
        >
          <HugeiconsIcon
            icon={ArrowLeft01Icon}
            className="rtl:rotate-180"
            aria-hidden="true"
          />
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          aria-label="Later"
          onClick={() => onMove(7)}
        >
          <HugeiconsIcon
            icon={ArrowRight01Icon}
            className="rtl:rotate-180"
            aria-hidden="true"
          />
        </Button>
        {from === today ? null : (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => onMove(0)}
          >
            Today
          </Button>
        )}
        <span className="ps-1 text-sm text-muted-foreground">
          <bdi>
            {formatBusinessDate(from)} –{" "}
            {formatBusinessDate(addDays(from, CALENDAR_DAYS - 1))}
          </bdi>
        </span>
      </div>
      <Table grid aria-label="Rooms by night">
        <TableHeader>
          <TableRow>
            <TableHead pinned>Room</TableHead>
            {days.map((date) => (
              <TableHead
                key={date}
                className="min-w-24 text-center"
                aria-current={date === today ? "date" : undefined}
              >
                <span className={date === today ? "text-foreground" : ""}>
                  {dayLabel(date)}
                </span>
              </TableHead>
            ))}
          </TableRow>
        </TableHeader>
        <TableBody>
          {rooms.map((room) => (
            <TableRow key={room.id}>
              <TableCell pinned>
                <span className="flex max-w-28 flex-col md:max-w-48">
                  <bdi dir="auto" className="truncate text-sm font-medium">
                    {room.label}
                  </bdi>
                  <bdi
                    dir="auto"
                    className="truncate text-xs text-muted-foreground"
                  >
                    {room.housekeeping === "out_of_use"
                      ? "Out of use"
                      : room.type_name}
                  </bdi>
                </span>
              </TableCell>
              {roomRow(
                stays.filter((stay) => stay.room_id === room.id),
                from,
                CALENDAR_DAYS,
                today
              ).map((cell) =>
                cell.kind === "stay" ? (
                  <TableCell
                    key={cell.from}
                    colSpan={cell.nights}
                    variant="slot"
                    className="max-w-0"
                  >
                    <Button
                      type="button"
                      size="sm"
                      variant={
                        cell.stay.status === "in_house"
                          ? "secondary"
                          : cell.stay.status === "booked"
                            ? "outline"
                            : "ghost"
                      }
                      className="w-full min-w-0 justify-start"
                      aria-label={`${room.label}: ${cell.stay.guest_name}, ${STATUS_WORDS[cell.stay.status]}, ${stayDates(cell.stay)}`}
                      title={`${cell.stay.guest_name} · ${STATUS_WORDS[cell.stay.status]}`}
                      onClick={() => onOpen({ stay: cell.stay })}
                    >
                      <bdi dir="auto" className="min-w-0 truncate">
                        {cell.stay.guest_name}
                      </bdi>
                    </Button>
                  </TableCell>
                ) : (
                  <TableCell
                    key={cell.date}
                    variant="slot"
                    className="min-w-24"
                  >
                    {cell.date >= today &&
                    room.housekeeping !== "out_of_use" ? (
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        className="w-full"
                        aria-label={`Book ${room.label} on ${formatBusinessDate(cell.date)}`}
                        onClick={() => onOpen({ room, arrives: cell.date })}
                      />
                    ) : null}
                  </TableCell>
                )
              )}
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  )
}

const DAY_LABEL = new Intl.DateTimeFormat("en-GB", {
  weekday: "short",
  day: "numeric",
  timeZone: "UTC",
})
function dayLabel(date: string): string {
  return DAY_LABEL.format(new Date(`${date}T00:00:00Z`))
}
