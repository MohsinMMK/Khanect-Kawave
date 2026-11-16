import { businessQueryKey } from "@/lib/session-runtime"
import { useState, type ReactNode } from "react"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { HugeiconsIcon } from "@hugeicons/react"
import {
  CheckmarkCircle02Icon,
  Location01Icon,
  Note01Icon,
  Package01Icon,
  Settings02Icon,
  SmartPhone01Icon,
} from "@hugeicons/core-free-icons"
import { useBusinessMutation as useMutation } from "@/lib/use-business-mutation"

import { DateTimePickerField } from "@/components/date-time-picker-field"
import { RecordAddFooter, RecordAddSheet } from "@/components/record-add-sheet"
import { IconTile } from "@/components/icon-tile"
import { ErrorAlert, QueryGate } from "@/components/query-state"
import {
  RecordFieldRow,
  RecordFieldSection,
  RecordSections,
} from "@/components/record-profile"
import {
  DatabaseReadCell,
  DatabaseStatusCell,
} from "@/components/database/database-cells"
import { DatabaseInlineTable } from "@/components/database/database-inline-table"
import type {
  DatabaseColumn,
  DatabaseOption,
} from "@/components/database/database-model"
import { databaseTone } from "@/components/database/database-status"
import type { StatusTone } from "@/lib/status-tones"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import {
  extendOrderReservation,
  fetchOrderReservations,
  releaseOrderReservation,
  reserveOrderLines,
} from "@/lib/api"
import { useIdempotencyKey } from "@/lib/idempotency"
import { formatShop, shopWallToUtc } from "@/lib/shop-time"
import {
  addQuantity,
  displayQuantity,
  quantityPositive,
  subQuantity,
} from "@/lib/money"
import type {
  OrderReservation,
  SalesWorkItem,
  SalesWorkLine,
} from "@/lib/types"

/**
 * What is still free to reserve on a line: its remaining quantity less the
 * line's active, unexpired holds, as the server counts them (ORD-2). Before
 * the holds load, or if a figure is unreadable, the remaining quantity stands.
 */
function reservableQuantity(
  line: SalesWorkLine,
  holds: readonly OrderReservation[] | undefined
): string {
  if (!holds) return displayQuantity(line.remaining_quantity)
  const now = Date.now()
  try {
    const held = holds
      .filter(
        (hold) =>
          hold.work_line_id === line.id &&
          hold.status === "active" &&
          (hold.expires_at === null || Date.parse(hold.expires_at) > now)
      )
      .reduce((total, hold) => addQuantity(total, hold.quantity), "0")
    const left = subQuantity(line.remaining_quantity, held)
    return quantityPositive(left) ? displayQuantity(left) : "0"
  } catch {
    return displayQuantity(line.remaining_quantity)
  }
}

const RESERVATION_STATUS: Record<
  OrderReservation["status"],
  { label: string; tone: StatusTone }
> = {
  active: { label: "Reserved", tone: "primary" },
  consumed: { label: "Invoiced", tone: "success" },
  released: { label: "Released", tone: "muted" },
  expired: { label: "Expired", tone: "muted" },
}

/** Every reservation status as a choice, coloured as its dot is. */
const RESERVATION_OPTIONS: readonly DatabaseOption[] = Object.entries(
  RESERVATION_STATUS
).map(([value, { label, tone }]) => ({
  value,
  label,
  tone: databaseTone(tone),
}))

/**
 * The reserved-stock table's columns on the shared database: the item
 * first, then its status as a dot and word, where it is held and until
 * when, and the row's actions when there are any. Every cell only shows.
 */
function holdColumns(
  holds: OrderReservation[],
  lines: SalesWorkItem["lines"],
  actions?: (hold: OrderReservation) => ReactNode
): DatabaseColumn<OrderReservation>[] {
  const itemNameOf = (hold: OrderReservation) =>
    lines.find((line) => line.id === hold.work_line_id)?.item_name ??
    (hold.device_id ? "Device" : "Item")
  const itemLabelOf = (hold: OrderReservation) =>
    hold.device_id
      ? itemNameOf(hold)
      : `${itemNameOf(hold)} · ${hold.quantity} units`
  const statusOf = (hold: OrderReservation) =>
    RESERVATION_STATUS[hold.status] ?? {
      label: "Reserved",
      tone: "primary" as const,
    }
  const heldOf = (hold: OrderReservation) =>
    `${hold.location_code ?? "Location not shown"}${
      hold.expires_at
        ? ` · expires ${formatShop(hold.expires_at)}`
        : " · no expiry"
    }`
  const columns: DatabaseColumn<OrderReservation>[] = [
    {
      id: "item",
      label: "Item",
      icon: Package01Icon,
      width: 260,
      title: true,
      type: "text",
      sortable: true,
      value: itemLabelOf,
      cell: (hold, wrapped) => (
        <span className="flex min-w-0 flex-1 items-center gap-2 ps-2">
          <IconTile size="sm">
            <HugeiconsIcon
              icon={hold.device_id ? SmartPhone01Icon : Package01Icon}
              aria-hidden="true"
            />
          </IconTile>
          <DatabaseReadCell wrapped={wrapped}>
            <bdi className="min-w-0 truncate">{itemLabelOf(hold)}</bdi>
          </DatabaseReadCell>
        </span>
      ),
    },
    {
      id: "status",
      label: "Status",
      icon: CheckmarkCircle02Icon,
      width: 140,
      type: "status",
      options: RESERVATION_OPTIONS,
      sortable: true,
      value: (hold) => hold.status,
      preview: (hold) => statusOf(hold).label,
      cell: (hold) => (
        <DatabaseStatusCell tone={statusOf(hold).tone}>
          {statusOf(hold).label}
        </DatabaseStatusCell>
      ),
    },
    {
      id: "held",
      label: "Held at",
      icon: Location01Icon,
      width: 300,
      type: "text",
      value: heldOf,
      cell: (hold, wrapped) => (
        <DatabaseReadCell wrapped={wrapped}>{heldOf(hold)}</DatabaseReadCell>
      ),
    },
  ]
  // Why a reservation was released, only when one of them says.
  if (holds.some((hold) => hold.status === "released" && hold.release_reason))
    columns.push({
      id: "reason",
      label: "Reason",
      icon: Note01Icon,
      width: 240,
      type: "text",
      value: (hold) =>
        hold.status === "released" ? (hold.release_reason ?? "") : "",
      cell: (hold, wrapped) => (
        <DatabaseReadCell wrapped={wrapped}>
          {hold.status === "released" && hold.release_reason
            ? hold.release_reason
            : ""}
        </DatabaseReadCell>
      ),
    })
  if (actions)
    columns.push({
      id: "actions",
      label: "Actions",
      icon: Settings02Icon,
      width: 200,
      noRules: true,
      value: () => null,
      cell: (hold) => <DatabaseReadCell>{actions(hold)}</DatabaseReadCell>,
    })
  return columns
}

function HoldsTable({
  holds,
  lines,
  caption,
  actions,
}: {
  holds: OrderReservation[]
  lines: SalesWorkItem["lines"]
  caption: string
  actions?: (hold: OrderReservation) => ReactNode
}) {
  return (
    <DatabaseInlineTable
      label={caption}
      storageKey={`kawave.order-reservations.${actions ? "tasks" : "summary"}.views.v1`}
      columns={holdColumns(holds, lines, actions)}
      rows={holds}
      rowId={(hold) => hold.id}
      rowLabel={(hold) =>
        lines.find((line) => line.id === hold.work_line_id)?.item_name ??
        (hold.device_id ? "Device" : "Item")
      }
      empty="No reserved stock"
      footer={`Total: ${holds.length} ${holds.length === 1 ? "reservation" : "reservations"}`}
      stackOnPhones
    />
  )
}

/**
 * Optional stock holds on an accepted sales order. The summary lists the
 * holds; owners and accountants add, release or extend them in the Hold
 * stock sheet. Acceptance alone never reserves stock.
 */
export function SalesReservationsPanel({
  work,
  canReserve,
  onChanged,
  disabled = false,
}: {
  work: SalesWorkItem
  canReserve: boolean
  onChanged: () => void | Promise<void>
  /** Locks the sheet trigger while another order action is in flight. */
  disabled?: boolean
}) {
  const queryClient = useQueryClient()
  const reserveKey = useIdempotencyKey("sales-work-reserve")
  const [sheetOpen, setSheetOpen] = useState(false)
  const [quantities, setQuantities] = useState<Record<string, string>>({})
  const [expiresAt, setExpiresAt] = useState("")
  const [reason, setReason] = useState("")
  const [actionError, setActionError] = useState<unknown>(null)

  const reservable =
    work.kind === "sales_order" &&
    (work.status === "accepted" || work.status === "partially_fulfilled")
  const reservations = useQuery({
    queryKey: businessQueryKey(["sales-work", work.id, "reservations"]),
    queryFn: () => fetchOrderReservations(work.id),
    enabled: reservable,
  })

  async function invalidate() {
    await queryClient.invalidateQueries({
      queryKey: businessQueryKey(["sales-work", work.id, "reservations"]),
    })
    await onChanged()
  }

  const reserve = useMutation({
    mutationFn: () => {
      const lines: {
        work_line_id: string
        quantity?: string
        device_id?: string
      }[] = []
      for (const line of work.lines) {
        if (line.kind === "service") continue
        if (line.kind === "device") {
          if (quantities[line.id] === "1" && line.device_id) {
            lines.push({ work_line_id: line.id, device_id: line.device_id })
          }
          continue
        }
        const quantity = (quantities[line.id] ?? "").trim()
        if (quantity !== "" && Number(quantity) > 0) {
          lines.push({ work_line_id: line.id, quantity })
        }
      }
      return reserveOrderLines(work.id, {
        idempotency_key: reserveKey.key,
        // The date-and-time field holds wall time in the shop's time zone,
        // never the browser's.
        expires_at: expiresAt ? shopWallToUtc(expiresAt) : null,
        lines,
      })
    },
    onSuccess: async () => {
      reserveKey.rotate()
      setQuantities({})
      setExpiresAt("")
      setActionError(null)
      await invalidate()
    },
    onError: setActionError,
  })

  const release = useMutation({
    mutationFn: (id: string) => releaseOrderReservation(id, reason),
    onSuccess: async () => {
      setReason("")
      setActionError(null)
      await invalidate()
    },
    onError: setActionError,
  })

  // Extend always sends the new deadline the staff member chose: the server
  // reads a missing one as "no expiry", which would hold the stock forever.
  const extend = useMutation({
    mutationFn: (id: string) =>
      extendOrderReservation(id, {
        reason,
        expires_at: shopWallToUtc(expiresAt),
      }),
    onSuccess: async () => {
      setReason("")
      setExpiresAt("")
      setActionError(null)
      await invalidate()
    },
    onError: setActionError,
  })

  if (!reservable) return null
  const holds = reservations.data ?? []
  const pending = reserve.isPending || release.isPending || extend.isPending
  const activeHolds = holds.filter((hold) => hold.status === "active")
  const stockLines = work.lines.filter((line) => line.kind !== "service")
  const dirty =
    Object.values(quantities).some((value) => value.trim() !== "") ||
    expiresAt !== "" ||
    reason.trim() !== ""

  function resetForm() {
    setQuantities({})
    setExpiresAt("")
    setReason("")
    setActionError(null)
  }

  return (
    <section
      aria-labelledby={`holds-${work.id}`}
      className="flex min-w-0 flex-col gap-3"
    >
      <div className="flex items-center justify-between gap-3">
        <h2 id={`holds-${work.id}`} className="text-sm font-medium">
          Reserved stock (optional)
        </h2>
        {canReserve ? (
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={disabled}
            onClick={() => setSheetOpen(true)}
          >
            Reserve stock…
          </Button>
        ) : null}
      </div>
      <QueryGate
        isPending={reservations.isPending}
        error={reservations.error}
        onRetry={() => void reservations.refetch()}
      >
        {holds.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            No stock is reserved for this order. Stock reserved for other orders
            still limits what you can invoice.
          </p>
        ) : (
          <HoldsTable
            holds={holds}
            lines={work.lines}
            caption="Reserved stock"
          />
        )}
      </QueryGate>
      {!canReserve ? (
        <p className="text-sm text-muted-foreground">
          Only owners and accountants can reserve, release or extend reserved
          stock.
        </p>
      ) : null}
      {canReserve ? (
        <RecordAddSheet
          icon={Package01Icon}
          open={sheetOpen}
          onOpenChange={setSheetOpen}
          title="Reserve stock"
          description={work.work_number}
          descriptionFit="yield"
          dirty={dirty}
          pending={pending}
          onDiscard={resetForm}
          form={{
            noValidate: true,
            onSubmit: (event) => {
              event.preventDefault()
              if (!pending) reserve.mutate()
            },
          }}
          footer={
            <RecordAddFooter>
              <Button type="submit" disabled={pending}>
                {reserve.isPending ? "Reserving…" : "Reserve"}
              </Button>
            </RecordAddFooter>
          }
        >
          <RecordSections>
            <Alert>
              <AlertTitle>Reserved stock stays aside until released</AlertTitle>
              <AlertDescription>
                Accepting a quote never reserves stock. Reserved stock covers
                exact devices or quantities at the current location, blocks
                other sales, transfers, returns and stock corrections, and is
                used up when this order is invoiced. There is no default expiry;
                times are in shop time.
              </AlertDescription>
            </Alert>
            <RecordFieldSection title="Items">
              {stockLines.map((line) => {
                const left = reservableQuantity(line, reservations.data)
                const remaining =
                  line.kind === "device"
                    ? quantityPositive(line.remaining_quantity) &&
                      !quantityPositive(left)
                      ? "Already reserved"
                      : "Enter 1 to reserve this exact device"
                    : `Remaining ${left} ${line.base_unit_symbol ?? ""}`.trim()
                return (
                  <RecordFieldRow
                    key={line.id}
                    label={line.item_name}
                    htmlFor={`reserve-${line.id}`}
                  >
                    <Input
                      id={`reserve-${line.id}`}
                      // The visible label is the item; the name also says
                      // how much is left to reserve.
                      aria-label={`${line.item_name} · remaining ${left} ${line.base_unit_symbol ?? ""}`.trim()}
                      inputMode="decimal"
                      disabled={pending}
                      placeholder={
                        line.kind === "device" ? "1 to reserve" : "Quantity"
                      }
                      value={quantities[line.id] ?? ""}
                      onChange={(event) =>
                        setQuantities((current) => ({
                          ...current,
                          [line.id]: event.target.value,
                        }))
                      }
                    />
                    <p className="text-xs text-muted-foreground">{remaining}</p>
                  </RecordFieldRow>
                )
              })}
            </RecordFieldSection>
            <RecordFieldSection title="Hold">
              <RecordFieldRow label="Expires" htmlFor="reserve-expires">
                <DateTimePickerField
                  id="reserve-expires"
                  label="Expiry (optional, shop time)"
                  externalLabel
                  placeholder="No expiry"
                  defaultTime="23:59"
                  disabled={pending}
                  value={expiresAt}
                  onChange={setExpiresAt}
                />
                <p className="text-xs text-muted-foreground">
                  Optional to reserve · needed to extend · shop time
                </p>
              </RecordFieldRow>
              <RecordFieldRow label="Reason" htmlFor="reserve-reason">
                <Input
                  id="reserve-reason"
                  disabled={pending}
                  value={reason}
                  onChange={(event) => setReason(event.target.value)}
                  maxLength={500}
                  placeholder="Why is this reservation changing?"
                />
                <p className="text-xs text-muted-foreground">
                  Needed to release or extend
                </p>
              </RecordFieldRow>
            </RecordFieldSection>
            {activeHolds.length > 0 ? (
              <RecordFieldSection title="Reserved now">
                {/* A task list: each active hold can be released with the
                    reason above, or extended with the reason and new expiry. */}
                <HoldsTable
                  holds={activeHolds}
                  lines={work.lines}
                  caption="Active reservations"
                  actions={(hold) => (
                    <span className="flex gap-2">
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={pending || reason.trim() === ""}
                        onClick={() => release.mutate(hold.id)}
                      >
                        Release
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={
                          pending || reason.trim() === "" || expiresAt === ""
                        }
                        onClick={() => extend.mutate(hold.id)}
                      >
                        Extend
                      </Button>
                    </span>
                  )}
                />
              </RecordFieldSection>
            ) : null}
            {actionError ? (
              <ErrorAlert error={actionError} title="Not saved" />
            ) : null}
          </RecordSections>
        </RecordAddSheet>
      ) : null}
    </section>
  )
}
