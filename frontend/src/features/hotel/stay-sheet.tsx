import { useId, useState } from "react"
import { MoreHorizontalIcon } from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { useNavigate } from "@tanstack/react-router"

import { AppSelect } from "@/components/app-select"
import { DatePickerField } from "@/components/date-picker-field"
import { FormSheet } from "@/components/form-sheet"
import { MoneyText } from "@/components/money-text"
import { ErrorAlert } from "@/components/query-state"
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
import { Textarea } from "@/components/ui/textarea"
import { CustomerCombobox } from "@/features/parties/customer-combobox"
import { billStay, fetchParties, moveStay, saveStay } from "@/lib/api"
import { useAuth } from "@/lib/auth"
import { newIdempotencyKey } from "@/lib/idempotency"
import {
  moneyPositive,
  multiplyMoneyByQuantity,
  parseStaffMoney,
} from "@/lib/money"
import { can } from "@/lib/permissions"
import { keys } from "@/lib/query-keys"
import { formatBusinessDate } from "@/lib/shop-time"
import { toast } from "@/lib/toast"
import type { Room, Stay, StayMove } from "@/lib/types"
import { useBusinessMutation } from "@/lib/use-business-mutation"

import { addDays, nightsBetween } from "./stays-model"

/** A stay to open, or where a new booking starts. */
export type StayDraftStart =
  | { stay: Stay }
  | { stay?: undefined; room?: Room; arrives: string }

type Draft = {
  room: string
  party: string | null
  arrives: string
  departs: string
  rate: string
  guests: string
  nationality: string
  note: string
}

function draftFor(start: StayDraftStart): Draft {
  const { stay } = start
  if (stay)
    return {
      room: stay.room_id,
      party: stay.party_id,
      arrives: stay.arrives_on,
      departs: stay.departs_on,
      rate: stay.nightly_rate,
      guests: String(stay.guests),
      nationality: stay.nationality ?? "",
      note: stay.note ?? "",
    }
  return {
    room: start.room?.id ?? "",
    party: null,
    arrives: start.arrives,
    departs: addDays(start.arrives, 1),
    rate: start.room?.nightly_price ?? "",
    guests: "1",
    nationality: "",
    note: "",
  }
}

const DONE: Readonly<Record<StayMove["to"], string>> = {
  check_in: "Guest checked in",
  check_out: "Guest checked out",
  cancel: "Booking cancelled",
  no_show: "Marked as did not come",
}

/**
 * One stay: booked, changed, checked in and checked out. The bill is an open
 * order, so paying it happens in Sell.
 */
export function StaySheet({
  open,
  onOpenChange,
  start,
  rooms,
  today,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  start: StayDraftStart
  rooms: readonly Room[]
  today: string
}) {
  const id = useId()
  const { user } = useAuth()
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const { stay } = start
  const parties = useQuery({ queryKey: keys.parties, queryFn: fetchParties })
  const [initial] = useState(() => draftFor(start))
  const [draft, setDraft] = useState(initial)
  const [newId] = useState(() => newIdempotencyKey("stay"))
  const [asking, setAsking] = useState<
    "check_out" | "cancel" | "no_show" | null
  >(null)
  const set = (change: Partial<Draft>) =>
    setDraft((current) => ({ ...current, ...change }))

  const room = rooms.find((each) => each.id === draft.room)
  const over =
    stay !== undefined && stay.status !== "booked" && stay.status !== "in_house"
  const arrived = stay?.status === "in_house"
  const mayPrice = can(user, "price_override")
  const dirty = JSON.stringify(draft) !== JSON.stringify(initial)
  const nights = nightsBetween(draft.arrives, draft.departs)
  const rate = parseStaffMoney(draft.rate)
  const guests = Number(draft.guests)
  const complete =
    Boolean(room && draft.party) &&
    nights > 0 &&
    rate !== null &&
    moneyPositive(rate) &&
    Number.isInteger(guests) &&
    guests >= 1 &&
    guests <= 20
  const nightsLeft = stay
    ? nightsBetween(stay.arrives_on, stay.departs_on) - stay.nights_billed
    : 0

  const refresh = () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: keys.stays }),
      queryClient.invalidateQueries({ queryKey: keys.rooms }),
      queryClient.invalidateQueries({ queryKey: keys.housekeeping }),
      queryClient.invalidateQueries({ queryKey: keys.posHeldCarts }),
    ])
  const save = useBusinessMutation({
    mutationFn: () =>
      saveStay(stay?.id ?? null, {
        ...(stay ? { expected_version: stay.version } : { id: newId }),
        room_id: draft.room,
        party_id: draft.party!,
        arrives_on: draft.arrives,
        departs_on: draft.departs,
        nightly_rate: rate!,
        guests,
        nationality: draft.nationality.trim() || null,
        note: draft.note.trim() || null,
      }),
    onSuccess: () => {
      toast.success(stay ? "Stay saved" : "Room booked")
      onOpenChange(false)
    },
    onSettled: refresh,
  })
  const move = useBusinessMutation({
    mutationFn: (change: StayMove) => moveStay(stay!.id, stay!.version, change),
    onSuccess: ({ held_cart_id }, change) => {
      toast.success(DONE[change.to])
      onOpenChange(false)
      if (change.to === "check_out" && held_cart_id)
        void navigate({ to: "/sell", search: { order: held_cart_id } })
    },
    onSettled: () => {
      setAsking(null)
      return refresh()
    },
  })
  const bill = useBusinessMutation({
    mutationFn: (through: "today" | "departure") => billStay(stay!.id, through),
    onSuccess: ({ held_cart_id }) => {
      onOpenChange(false)
      void navigate({ to: "/sell", search: { order: held_cart_id } })
    },
    onSettled: refresh,
  })
  const pending = save.isPending || move.isPending || bill.isPending
  const failed = save.error ?? move.error ?? bill.error

  /** Opens what is there to pay, or Sell for this guest when all is paid. */
  function openBill() {
    if (!stay) return
    if (nightsLeft > 0 || stay.open_bill_id) bill.mutate("departure")
    else {
      onOpenChange(false)
      void navigate({ to: "/sell", search: { customer: stay.party_id } })
    }
  }

  const canCheckIn =
    stay?.status === "booked" &&
    today >= stay.arrives_on &&
    today < stay.departs_on
  const menu =
    stay && !over && !dirty ? (
      <DropdownMenu>
        <DropdownMenuTrigger
          render={
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              aria-label="More actions"
            />
          }
        >
          <HugeiconsIcon icon={MoreHorizontalIcon} aria-hidden="true" />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          {can(user, "customer_payment_record") ? (
            <DropdownMenuItem
              onClick={() =>
                void navigate({
                  to: "/money",
                  search: { task: "customer-deposit", party: stay.party_id },
                })
              }
            >
              Take a deposit
            </DropdownMenuItem>
          ) : null}
          {arrived && nightsLeft > 0 ? (
            <DropdownMenuItem onClick={() => bill.mutate("today")}>
              Bill nights so far
            </DropdownMenuItem>
          ) : null}
          {stay.status === "booked" && today >= stay.arrives_on ? (
            <DropdownMenuItem onClick={() => setAsking("no_show")}>
              Guest did not come
            </DropdownMenuItem>
          ) : null}
          {stay.nights_billed === 0 ? (
            <DropdownMenuItem
              variant="destructive"
              onClick={() => setAsking("cancel")}
            >
              Cancel {arrived ? "stay" : "booking"}
            </DropdownMenuItem>
          ) : null}
        </DropdownMenuContent>
      </DropdownMenu>
    ) : undefined

  const stayedNights = stay
    ? Math.max(1, nightsBetween(stay.arrives_on, today))
    : 0
  const leavesEarly =
    arrived && stayedNights < nightsBetween(stay.arrives_on, stay.departs_on)

  return (
    <>
      <FormSheet
        open={open}
        onOpenChange={onOpenChange}
        title={stay ? `${stay.guest_name} · ${stay.room_label}` : "New booking"}
        headerActions={menu}
        dirty={dirty}
        pending={pending}
        showMobileClose={false}
        form={{
          id: `${id}-form`,
          noValidate: true,
          onSubmit: (event) => {
            event.preventDefault()
            if (complete && !over && (dirty || !stay) && !pending) save.mutate()
          },
        }}
        footer={(close) =>
          stay && (over || !dirty) ? (
            <>
              {stay.status === "booked" ? (
                <Button type="button" variant="outline" onClick={close}>
                  Close
                </Button>
              ) : (
                <Button
                  type="button"
                  variant="outline"
                  disabled={pending}
                  onClick={openBill}
                >
                  {nightsLeft > 0 || stay.open_bill_id
                    ? "Open bill"
                    : "Sell extras"}
                </Button>
              )}
              {canCheckIn ? (
                <Button
                  key="check-in"
                  type="button"
                  disabled={pending}
                  onClick={() => move.mutate({ to: "check_in" })}
                >
                  Check in
                </Button>
              ) : arrived ? (
                <Button
                  key="check-out"
                  type="button"
                  disabled={pending}
                  onClick={() => setAsking("check_out")}
                >
                  Check out
                </Button>
              ) : null}
            </>
          ) : (
            <>
              <Button
                type="button"
                variant="outline"
                disabled={pending}
                onClick={close}
              >
                Cancel
              </Button>
              <Button key="save" type="submit" disabled={!complete || pending}>
                {stay ? "Save" : "Book"}
              </Button>
            </>
          )
        }
      >
        <fieldset disabled={over || pending} className="min-w-0">
          <FieldGroup>
            {failed ? <ErrorAlert error={failed} /> : null}
            <CustomerCombobox
              label="Guest"
              placeholder="Choose a guest"
              clearable={false}
              value={draft.party}
              onChange={(party) => set({ party })}
              parties={parties.data ?? []}
              disabled={over || parties.isPending}
              canAdd={can(user, "party_write")}
            />
            <Field>
              <FieldLabel htmlFor={`${id}-room`}>Room</FieldLabel>
              <AppSelect
                id={`${id}-room`}
                value={draft.room}
                placeholder="Choose a room"
                disabled={over}
                options={rooms.map((each) => ({
                  value: each.id,
                  label: `${each.label} · ${each.type_name}`,
                }))}
                onChange={(value) => {
                  const price = rooms.find(
                    (each) => each.id === value
                  )?.nightly_price
                  set({ room: value, ...(price ? { rate: price } : {}) })
                }}
              />
            </Field>
            <div className="grid gap-4 sm:grid-cols-2">
              <DatePickerField
                id={`${id}-arrives`}
                label="Arrives"
                value={draft.arrives}
                today={today}
                clearable={false}
                minDate={
                  initial.arrives < today && stay ? initial.arrives : today
                }
                disabled={over || arrived}
                onChange={(arrives) =>
                  set({
                    arrives,
                    departs:
                      draft.departs > arrives
                        ? draft.departs
                        : addDays(arrives, 1),
                  })
                }
              />
              <DatePickerField
                id={`${id}-departs`}
                label="Leaves"
                value={draft.departs}
                today={today}
                clearable={false}
                minDate={addDays(draft.arrives, 1)}
                disabled={over}
                onChange={(departs) => set({ departs })}
              />
              <Field>
                <FieldLabel htmlFor={`${id}-rate`}>Price per night</FieldLabel>
                <Input
                  id={`${id}-rate`}
                  value={draft.rate}
                  inputMode="decimal"
                  autoComplete="off"
                  disabled={over || (!mayPrice && Boolean(room?.nightly_price))}
                  onChange={(event) => set({ rate: event.target.value })}
                />
              </Field>
              <Field>
                <FieldLabel htmlFor={`${id}-guests`}>Guests</FieldLabel>
                <Input
                  id={`${id}-guests`}
                  value={draft.guests}
                  inputMode="numeric"
                  autoComplete="off"
                  maxLength={2}
                  onChange={(event) => set({ guests: event.target.value })}
                />
              </Field>
            </div>
            <Field>
              <FieldLabel htmlFor={`${id}-nationality`}>Nationality</FieldLabel>
              <Input
                id={`${id}-nationality`}
                value={draft.nationality}
                maxLength={60}
                autoComplete="off"
                dir="auto"
                onChange={(event) => set({ nationality: event.target.value })}
              />
            </Field>
            <Field>
              <FieldLabel htmlFor={`${id}-note`}>Note</FieldLabel>
              <Textarea
                id={`${id}-note`}
                value={draft.note}
                maxLength={500}
                dir="auto"
                onChange={(event) => set({ note: event.target.value })}
              />
            </Field>
            {nights > 0 && rate ? (
              <p className="flex items-baseline justify-between gap-2 text-sm">
                <span className="text-muted-foreground">
                  {nights} {nights === 1 ? "night" : "nights"}
                </span>
                <MoneyText
                  value={multiplyMoneyByQuantity(rate, String(nights))}
                />
              </p>
            ) : null}
          </FieldGroup>
        </fieldset>
      </FormSheet>
      <AlertDialog
        open={asking !== null}
        onOpenChange={(next) => {
          if (!next && !pending) setAsking(null)
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {asking === "check_out"
                ? `Check out ${stay?.guest_name ?? ""}?`
                : asking === "no_show"
                  ? "Guest did not come?"
                  : "Cancel this stay?"}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {asking === "check_out"
                ? leavesEarly
                  ? `They booked until ${formatBusinessDate(stay.departs_on)}. Choose the nights to charge.`
                  : "The room is marked for cleaning, and the bill opens in Sell."
                : "The room becomes free for other guests. Deposits are not returned by this."}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={pending}>Go back</AlertDialogCancel>
            {asking === "check_out" && leavesEarly ? (
              <Button
                type="button"
                variant="outline"
                disabled={pending}
                onClick={() =>
                  move.mutate({ to: "check_out", charge: "booked" })
                }
              >
                All nights booked
              </Button>
            ) : null}
            <AlertDialogAction
              variant={asking === "check_out" ? "default" : "destructive"}
              disabled={pending}
              onClick={() => {
                if (asking === "check_out")
                  move.mutate({ to: "check_out", charge: "stayed" })
                else if (asking) move.mutate({ to: asking })
              }}
            >
              {asking === "check_out"
                ? leavesEarly
                  ? `${stayedNights} ${stayedNights === 1 ? "night" : "nights"} stayed`
                  : "Check out"
                : asking === "no_show"
                  ? "Did not come"
                  : "Cancel stay"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  )
}
