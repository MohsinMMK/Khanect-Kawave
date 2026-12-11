import { CleaningBucketIcon } from "@hugeicons/core-free-icons"
import { useQuery, useQueryClient } from "@tanstack/react-query"

import { CompactEmpty } from "@/components/compact-empty"
import { DatabaseStatusChip } from "@/components/database/database-cells"
import { QueryGate } from "@/components/query-state"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  DatabaseBody,
  DatabaseCardFrame,
  DatabaseLane,
} from "@/components/ui/database"
import { WorkspaceToolbar } from "@/components/workspace-toolbar"
import { fetchHousekeeping, setRoomState } from "@/lib/api"
import { useAuth } from "@/lib/auth"
import { can } from "@/lib/permissions"
import { keys } from "@/lib/query-keys"
import type { StatusTone } from "@/lib/status-tones"
import { toast } from "@/lib/toast"
import type { HousekeepingRoom, RoomState } from "@/lib/types"
import { useBusinessMutation } from "@/lib/use-business-mutation"

const REFRESH_MS = 30_000

const LANES: readonly {
  state: RoomState
  label: string
  tone: StatusTone
  empty: string
}[] = [
  { state: "dirty", label: "To clean", tone: "warning", empty: "All clean." },
  { state: "clean", label: "Clean", tone: "success", empty: "None yet." },
  { state: "out_of_use", label: "Out of use", tone: "muted", empty: "None." },
]

/** What a room can be marked from where it is, the usual one first. */
const NEXT: Readonly<Record<RoomState, readonly [RoomState, string][]>> = {
  dirty: [
    ["clean", "Clean"],
    ["out_of_use", "Out of use"],
  ],
  clean: [
    ["dirty", "Needs cleaning"],
    ["out_of_use", "Out of use"],
  ],
  out_of_use: [["dirty", "Back in use"]],
}

/** Which rooms to clean (0135): no guest's name and no money. */
export function HousekeepingScreen() {
  const { user } = useAuth()
  const mayMark = can(user, "rooms_update")
  const queryClient = useQueryClient()
  const rooms = useQuery({
    queryKey: keys.housekeeping,
    queryFn: fetchHousekeeping,
    refetchInterval: REFRESH_MS,
  })
  const mark = useBusinessMutation({
    mutationFn: ({ id, state }: { id: string; state: RoomState }) =>
      setRoomState(id, state),
    // A mark shows at once and is undone if the server refuses it.
    onMutate: async ({ id, state }) => {
      await queryClient.cancelQueries({ queryKey: keys.housekeeping })
      queryClient.setQueryData<HousekeepingRoom[]>(
        keys.housekeeping,
        (current) =>
          current?.map((room) =>
            room.id === id ? { ...room, housekeeping: state } : room
          )
      )
    },
    onError: (error) =>
      toast.error(
        error instanceof Error ? error.message : "The room was not marked."
      ),
    onSettled: () =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: keys.housekeeping }),
        queryClient.invalidateQueries({ queryKey: keys.rooms }),
      ]),
  })
  return (
    <div className="min-w-0">
      <WorkspaceToolbar
        titleBand
        title="Housekeeping"
        titleIcon={CleaningBucketIcon}
      />
      <QueryGate
        isPending={rooms.isPending}
        error={rooms.data ? null : rooms.error}
        onRetry={() => void rooms.refetch()}
        isRetrying={rooms.isFetching}
        errorTitle="Could not load the rooms"
      >
        <DatabaseBody>
          {rooms.data?.length ? (
            <div
              role="group"
              aria-label="Rooms"
              className="flex flex-col gap-3 md:flex-row md:items-start"
            >
              {LANES.map((lane) => {
                const here = rooms.data.filter(
                  (room) => room.housekeeping === lane.state
                )
                return (
                  <DatabaseLane
                    key={lane.state}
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
                      here.map((room) => (
                        <RoomCard
                          key={room.id}
                          room={room}
                          onMark={
                            mayMark
                              ? (state) => mark.mutate({ id: room.id, state })
                              : undefined
                          }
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
          ) : (
            <CompactEmpty>
              No rooms yet. An owner adds them in Settings › Rooms.
            </CompactEmpty>
          )}
        </DatabaseBody>
      </QueryGate>
    </div>
  )
}

function RoomCard({
  room,
  onMark,
}: {
  room: HousekeepingRoom
  onMark?: (state: RoomState) => void
}) {
  const facts = [
    room.leaving_today ? "Leaving today" : room.occupied ? "Guest staying" : "",
    room.arriving_today ? "Arriving today" : "",
  ].filter(Boolean)
  return (
    <DatabaseCardFrame aria-label={room.label}>
      <div className="flex flex-col gap-2 p-3">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <bdi dir="auto" className="min-w-0 truncate text-sm font-medium">
            {room.label}
          </bdi>
          {room.area ? (
            <bdi dir="auto" className="text-xs text-muted-foreground">
              {room.area}
            </bdi>
          ) : null}
          {facts.map((fact) => (
            <Badge key={fact} variant="outline">
              {fact}
            </Badge>
          ))}
        </div>
        {onMark ? (
          <div className="flex flex-wrap gap-2">
            {NEXT[room.housekeeping].map(([state, label], index) => (
              <Button
                key={state}
                type="button"
                size="sm"
                variant={index === 0 ? "outline" : "ghost"}
                aria-label={`${room.label}: ${label}`}
                onClick={() => onMark(state)}
              >
                {label}
              </Button>
            ))}
          </div>
        ) : null}
      </div>
    </DatabaseCardFrame>
  )
}
