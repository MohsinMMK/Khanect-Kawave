import {
  BedDoubleIcon,
  Delete02Icon,
  MoreHorizontalIcon,
  PencilEdit02Icon,
} from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { useId, useRef, useState } from "react"

import { AppSelect } from "@/components/app-select"
import { CompactEmpty } from "@/components/compact-empty"
import { FormSheet } from "@/components/form-sheet"
import { ErrorAlert, QueryGate } from "@/components/query-state"
import {
  SettingsGroup,
  SettingsList,
  SettingsListIcon,
  SettingsListItem,
} from "@/components/settings-rows"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { fetchRooms, removeRoom, saveRoom } from "@/lib/api"
import { useT } from "@/lib/i18n/i18n"
import { formatMoney, moneyPositive, parseStaffMoney } from "@/lib/money"
import { keys } from "@/lib/query-keys"
import { toast } from "@/lib/toast"
import type { Room, RoomType } from "@/lib/types"
import { useBusinessMutation } from "@/lib/use-business-mutation"

import { SectionHeader } from "./settings-chrome"
import { errorMessage } from "./settings-model"

const NAME_MAX = 40
const NEW_TYPE = "new"

/**
 * Settings › Rooms: a hotel's rooms (0135). A room's type is an ordinary
 * item, so its price and picture are changed in Catalog.
 */
export function RoomsSection() {
  const t = useT()
  const queryClient = useQueryClient()
  const rooms = useQuery({ queryKey: keys.rooms, queryFn: fetchRooms })
  const addRef = useRef<HTMLButtonElement>(null)
  const sessions = useRef(0)
  const [editing, setEditing] = useState<{
    session: number
    room: Room | null
  } | null>(null)
  const [sheetOpen, setSheetOpen] = useState(false)
  const [removing, setRemoving] = useState<Room | null>(null)
  const remove = useBusinessMutation({
    mutationFn: (room: Room) => removeRoom(room.id),
    onSuccess: (next) => {
      queryClient.setQueryData(keys.rooms, next)
      setRemoving(null)
      toast.success("Room removed")
    },
  })
  const list = rooms.data?.rooms ?? []
  const areas = [...new Set(list.map((room) => room.area ?? ""))]

  function openEditor(room: Room | null) {
    sessions.current += 1
    setEditing({ session: sessions.current, room })
    setSheetOpen(true)
  }

  return (
    <section
      className="flex min-w-0 flex-col gap-6"
      aria-labelledby="rooms-heading"
    >
      <SectionHeader
        section="rooms"
        id="rooms-heading"
        title={t("settings.section.rooms")}
        primaryActionRef={addRef}
        primaryAction={
          rooms.isSuccess
            ? {
                label: "Add room",
                shortLabel: "Add",
                onClick: () => openEditor(null),
              }
            : null
        }
      />
      <QueryGate
        isPending={rooms.isPending}
        error={rooms.error}
        errorTitle="Could not load the rooms"
        recovery={errorMessage(rooms.error)}
        onRetry={() => void rooms.refetch()}
        isRetrying={rooms.isFetching}
      >
        {list.length ? (
          areas.map((area) => (
            <SettingsGroup
              key={area || "none"}
              title={<span dir="auto">{area || "Rooms"}</span>}
            >
              <SettingsList aria-label={area || "Rooms"}>
                {list
                  .filter((room) => (room.area ?? "") === area)
                  .map((room) => (
                    <SettingsListItem
                      key={room.id}
                      media={
                        <SettingsListIcon>
                          <HugeiconsIcon icon={BedDoubleIcon} />
                        </SettingsListIcon>
                      }
                      title={<span dir="auto">{room.label}</span>}
                      description={`${room.type_name} · ${room.nightly_price ? formatMoney(room.nightly_price) : "No price yet"}`}
                      actions={
                        <DropdownMenu>
                          <DropdownMenuTrigger
                            render={
                              <Button
                                type="button"
                                variant="ghost"
                                size="icon"
                                aria-label={`Actions for ${room.label}`}
                              />
                            }
                          >
                            <HugeiconsIcon
                              icon={MoreHorizontalIcon}
                              aria-hidden="true"
                            />
                          </DropdownMenuTrigger>
                          <DropdownMenuContent align="end" className="w-48">
                            <DropdownMenuItem onClick={() => openEditor(room)}>
                              <HugeiconsIcon
                                icon={PencilEdit02Icon}
                                aria-hidden="true"
                              />
                              Edit room
                            </DropdownMenuItem>
                            <DropdownMenuItem
                              variant="destructive"
                              onClick={() => {
                                remove.reset()
                                setRemoving(room)
                              }}
                            >
                              <HugeiconsIcon
                                icon={Delete02Icon}
                                aria-hidden="true"
                              />
                              Remove room
                            </DropdownMenuItem>
                          </DropdownMenuContent>
                        </DropdownMenu>
                      }
                    />
                  ))}
              </SettingsList>
            </SettingsGroup>
          ))
        ) : (
          <CompactEmpty>No rooms yet.</CompactEmpty>
        )}
      </QueryGate>
      {editing ? (
        <RoomSheet
          key={editing.session}
          open={sheetOpen}
          onOpenChange={setSheetOpen}
          room={editing.room}
          types={rooms.data?.types ?? []}
        />
      ) : null}
      <AlertDialog
        open={removing !== null}
        onOpenChange={(open) => {
          if (!open && !remove.isPending) setRemoving(null)
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              Remove room {removing?.label ?? ""}?
            </AlertDialogTitle>
            <AlertDialogDescription>
              Past sales keep their records.
            </AlertDialogDescription>
          </AlertDialogHeader>
          {remove.error ? <ErrorAlert error={remove.error} /> : null}
          <AlertDialogFooter>
            <AlertDialogCancel disabled={remove.isPending}>
              Keep
            </AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              disabled={remove.isPending}
              onClick={() => {
                if (removing) remove.mutate(removing)
              }}
            >
              Remove room
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  )
}

function RoomSheet({
  open,
  onOpenChange,
  room,
  types,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  room: Room | null
  types: readonly RoomType[]
}) {
  const id = useId()
  const queryClient = useQueryClient()
  const nameRef = useRef<HTMLInputElement>(null)
  const [initial] = useState(() => ({
    label: room?.label ?? "",
    area: room?.area ?? "",
    type: room?.variant_id ?? types[0]?.variant_id ?? NEW_TYPE,
    typeName: "",
    price: "",
  }))
  const [draft, setDraft] = useState(initial)
  const set = (change: Partial<typeof draft>) =>
    setDraft((current) => ({ ...current, ...change }))
  const price = parseStaffMoney(draft.price)
  const isNew = draft.type === NEW_TYPE
  const complete =
    draft.label.trim() !== "" &&
    (!isNew ||
      (draft.typeName.trim() !== "" && price !== null && moneyPositive(price)))
  const save = useBusinessMutation({
    mutationFn: () =>
      saveRoom(room?.id ?? null, {
        label: draft.label.trim(),
        area: draft.area.trim() || null,
        ...(isNew
          ? {
              new_type: {
                name: draft.typeName.trim(),
                nightly_price: price!,
              },
            }
          : { variant_id: draft.type }),
      }),
    onSuccess: (next) => {
      queryClient.setQueryData(keys.rooms, next)
      toast.success(room ? "Room saved" : "Room added")
      onOpenChange(false)
    },
  })
  return (
    <FormSheet
      open={open}
      onOpenChange={onOpenChange}
      title={room ? "Edit room" : "Add room"}
      dirty={JSON.stringify(draft) !== JSON.stringify(initial)}
      pending={save.isPending}
      initialFocusRef={nameRef}
      showMobileClose={false}
      form={{
        id: `${id}-form`,
        noValidate: true,
        onSubmit: (event) => {
          event.preventDefault()
          if (complete && !save.isPending) save.mutate()
        },
      }}
      footer={(close) => (
        <>
          <Button
            type="button"
            variant="outline"
            disabled={save.isPending}
            onClick={close}
          >
            Cancel
          </Button>
          <Button type="submit" disabled={!complete || save.isPending}>
            {room ? "Save" : "Add"}
          </Button>
        </>
      )}
    >
      <FieldGroup>
        {save.error ? <ErrorAlert error={save.error} /> : null}
        <div className="grid gap-4 sm:grid-cols-2">
          <Field>
            <FieldLabel htmlFor={`${id}-name`}>Room name or number</FieldLabel>
            <Input
              ref={nameRef}
              id={`${id}-name`}
              value={draft.label}
              maxLength={NAME_MAX}
              autoComplete="off"
              dir="auto"
              onChange={(event) => set({ label: event.target.value })}
            />
          </Field>
          <Field>
            <FieldLabel htmlFor={`${id}-area`}>Floor</FieldLabel>
            <Input
              id={`${id}-area`}
              value={draft.area}
              maxLength={NAME_MAX}
              autoComplete="off"
              dir="auto"
              onChange={(event) => set({ area: event.target.value })}
            />
          </Field>
        </div>
        <Field>
          <FieldLabel htmlFor={`${id}-type`}>Room type</FieldLabel>
          <AppSelect
            id={`${id}-type`}
            value={draft.type}
            placeholder="Choose a type"
            options={[
              ...types.map((type) => ({
                value: type.variant_id,
                label: type.name,
              })),
              { value: NEW_TYPE, label: "New type" },
            ]}
            onChange={(type) => set({ type })}
          />
        </Field>
        {isNew ? (
          <div className="grid gap-4 sm:grid-cols-2">
            <Field>
              <FieldLabel htmlFor={`${id}-type-name`}>Type name</FieldLabel>
              <Input
                id={`${id}-type-name`}
                value={draft.typeName}
                maxLength={80}
                autoComplete="off"
                dir="auto"
                onChange={(event) => set({ typeName: event.target.value })}
              />
            </Field>
            <Field>
              <FieldLabel htmlFor={`${id}-price`}>Price per night</FieldLabel>
              <Input
                id={`${id}-price`}
                value={draft.price}
                inputMode="decimal"
                autoComplete="off"
                onChange={(event) => set({ price: event.target.value })}
              />
            </Field>
          </div>
        ) : null}
      </FieldGroup>
    </FormSheet>
  )
}
