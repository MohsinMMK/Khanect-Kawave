import { businessQueryKey } from "@/lib/session-runtime"
import { useState, type ReactNode } from "react"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { HugeiconsIcon } from "@hugeicons/react"
import { Package01Icon, SmartPhone01Icon } from "@hugeicons/core-free-icons"
import { useBusinessMutation as useMutation } from "@/lib/use-business-mutation"

import { FormSheet } from "@/components/form-sheet"
import { IconTile } from "@/components/icon-tile"
import { ErrorAlert, QueryGate } from "@/components/query-state"
import {
  RecordsTable,
  type RecordsTableColumn,
} from "@/components/records-table"
import { StatusDot, type StatusTone } from "@/components/register-cells"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { Field, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import {
  extendOrderReservation,
  fetchOrderReservations,
  releaseOrderReservation,
  reserveOrderLines,
} from "@/lib/api"
import { useIdempotencyKey } from "@/lib/idempotency"
import { formatQatar, qatarWallToUtc } from "@/lib/qatar"
import type { OrderReservation, SalesWorkItem } from "@/lib/types"

const RESERVATION_STATUS: Record<
  OrderReservation["status"],
  { label: string; tone: StatusTone }
> = {
  active: { label: "Reserved", tone: "primary" },
  consumed: { label: "Invoiced", tone: "success" },
  released: { label: "Released", tone: "muted" },
  expired: { label: "Expired", tone: "muted" },
}

/**
 * The reserved-stock table's columns, as the customer register lays them
 * out: the item first, then its status as a dot and word, where it is held
 * and until when, and the row's actions when there are any.
 */
function holdColumns(
  holds: OrderReservation[],
  lines: SalesWorkItem["lines"],
  actions?: (hold: OrderReservation) => ReactNode
): RecordsTableColumn<OrderReservation>[] {
  const columns: RecordsTableColumn<OrderReservation>[] = [
    {
      id: "item",
      header: "Item",
      cell: (hold) => {
        const itemName =
          lines.find((line) => line.id === hold.work_line_id)?.item_name ??
          (hold.device_id ? "Device" : "Item")
        return (
          <span className="flex max-w-40 min-w-0 items-center gap-2 sm:max-w-68">
            <IconTile size="sm">
              <HugeiconsIcon
                icon={hold.device_id ? SmartPhone01Icon : Package01Icon}
                aria-hidden="true"
              />
            </IconTile>
            <bdi className="min-w-0 truncate">
              {hold.device_id
                ? itemName
                : `${itemName} · ${hold.quantity} units`}
            </bdi>
          </span>
        )
      },
    },
    {
      id: "status",
      header: "Status",
      kind: "status",
      cell: (hold) => {
        const status = RESERVATION_STATUS[hold.status] ?? {
          label: "Reserved",
          tone: "primary" as const,
        }
        return <StatusDot tone={status.tone}>{status.label}</StatusDot>
      },
    },
    {
      id: "held",
      header: "Held at",
      hideOnMobile: true,
      cell: (hold) => (
        <span>
          {hold.location_code ?? "Location not shown"}
          {hold.expires_at
            ? ` · expires ${formatQatar(hold.expires_at)} (Qatar time)`
            : " · no expiry"}
        </span>
      ),
    },
  ]
  // Why a reservation was released, only when one of them says.
  if (holds.some((hold) => hold.status === "released" && hold.release_reason))
    columns.push({
      id: "reason",
      header: "Reason",
      hideOnMobile: true,
      wrap: true,
      cell: (hold) =>
        hold.status === "released" && hold.release_reason
          ? hold.release_reason
          : "",
    })
  if (actions)
    columns.push({
      id: "actions",
      header: "Actions",
      kind: "actions",
      cell: actions,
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
    <RecordsTable
      density="register"
      dividers={false}
      rows={holds}
      columns={holdColumns(holds, lines, actions)}
      caption={caption}
      emptyTitle="No reserved stock"
      emptyDescription=""
      columnFit
      pinFirstColumn
      footer={`Total: ${holds.length} ${holds.length === 1 ? "reservation" : "reservations"}`}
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
        // datetime-local wall time is entered as Asia/Qatar, never the
        // browser timezone.
        expires_at: expiresAt ? qatarWallToUtc(expiresAt) : null,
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

  const extend = useMutation({
    mutationFn: (id: string) =>
      extendOrderReservation(id, {
        reason,
        expires_at: expiresAt ? qatarWallToUtc(expiresAt) : null,
      }),
    onSuccess: async () => {
      setReason("")
      setActionError(null)
      await invalidate()
    },
    onError: setActionError,
  })

  if (!reservable) return null
  const holds = reservations.data ?? []
  const pending = reserve.isPending || release.isPending || extend.isPending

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
        <FormSheet
          open={sheetOpen}
          onOpenChange={setSheetOpen}
          title="Reserve stock"
          description={`Set aside exact devices or quantities for ${work.work_number}.`}
          // Fields plus the order's existing reservations to release or extend.
          size="lg"
          pending={pending}
          footer={
            <Button disabled={pending} onClick={() => reserve.mutate()}>
              {reserve.isPending ? "Reserving…" : "Reserve"}
            </Button>
          }
        >
          <div className="flex flex-col gap-4">
            <Alert>
              <AlertTitle>Reserved stock stays aside until released</AlertTitle>
              <AlertDescription>
                Accepting a quote never reserves stock. Reserved stock covers
                exact devices or quantities at the current location, blocks
                other sales, transfers, returns and stock corrections, and is
                used up when this order is invoiced. There is no default expiry;
                times are in Qatar time.
              </AlertDescription>
            </Alert>
            {actionError ? <ErrorAlert error={actionError} /> : null}
            {holds.some((hold) => hold.status === "active") ? (
              <HoldsTable
                holds={holds.filter((hold) => hold.status === "active")}
                lines={work.lines}
                caption="Active reservations"
                actions={(hold) => (
                  <span className="flex gap-2">
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={pending || reason.trim() === ""}
                      onClick={() => release.mutate(hold.id)}
                    >
                      Release
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={pending || reason.trim() === ""}
                      onClick={() => extend.mutate(hold.id)}
                    >
                      Extend
                    </Button>
                  </span>
                )}
              />
            ) : null}
            <div className="grid gap-3">
              {work.lines
                .filter((line) => line.kind !== "service")
                .map((line) => (
                  <Field key={line.id}>
                    <FieldLabel htmlFor={`reserve-${line.id}`}>
                      {line.item_name} · remaining {line.remaining_quantity}{" "}
                      {line.kind === "device"
                        ? "(enter 1 to reserve this exact device)"
                        : (line.base_unit_symbol ?? "")}
                    </FieldLabel>
                    <Input
                      id={`reserve-${line.id}`}
                      inputMode="decimal"
                      disabled={pending}
                      placeholder={
                        line.kind === "device" ? "1 to reserve" : "quantity"
                      }
                      value={quantities[line.id] ?? ""}
                      onChange={(event) =>
                        setQuantities((current) => ({
                          ...current,
                          [line.id]: event.target.value,
                        }))
                      }
                    />
                  </Field>
                ))}
            </div>
            <Field>
              <FieldLabel htmlFor="reserve-expires">
                Expiry (optional, Qatar time)
              </FieldLabel>
              <Input
                id="reserve-expires"
                type="datetime-local"
                disabled={pending}
                value={expiresAt}
                onChange={(event) => setExpiresAt(event.target.value)}
              />
            </Field>
            <Field>
              <FieldLabel htmlFor="reserve-reason">
                Reason (required to release or extend)
              </FieldLabel>
              <Input
                id="reserve-reason"
                disabled={pending}
                value={reason}
                onChange={(event) => setReason(event.target.value)}
                placeholder="Why is this reservation changing?"
              />
            </Field>
          </div>
        </FormSheet>
      ) : null}
    </section>
  )
}
