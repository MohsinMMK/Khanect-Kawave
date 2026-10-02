import { businessQueryKey } from "@/lib/session-runtime"
import { useState } from "react"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { useBusinessMutation as useMutation } from "@/lib/use-business-mutation"

import { ErrorAlert, QueryGate } from "@/components/query-state"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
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

function statusVariant(status: OrderReservation["status"]) {
  return status === "active" ? "secondary" : "outline"
}

export function SalesReservationsPanel({
  work,
  canReserve,
  onChanged,
}: {
  work: SalesWorkItem
  canReserve: boolean
  onChanged: () => void | Promise<void>
}) {
  const queryClient = useQueryClient()
  const reserveKey = useIdempotencyKey("sales-work-reserve")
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

  return (
    <Card>
      <CardHeader>
        <CardTitle>Stock holds (optional reservation)</CardTitle>
      </CardHeader>
      <CardContent>
        <div className="flex flex-col gap-4">
          <Alert>
            <AlertTitle>Explicit holds only</AlertTitle>
            <AlertDescription>
              Acceptance alone never reserves stock. Holds cover exact devices
              or quantity units at the current location, block other sales,
              transfers, returns, and adjustments, and are consumed by this
              order&apos;s own fulfillment. Expiry has no default; shown in
              Qatar time.
            </AlertDescription>
          </Alert>
          {actionError ? <ErrorAlert error={actionError} /> : null}
          <QueryGate
            isPending={reservations.isPending}
            error={reservations.error}
            onRetry={() => void reservations.refetch()}
          >
            <div className="flex flex-col gap-2 text-sm">
              {(reservations.data ?? []).length === 0 ? (
                <p className="text-muted-foreground">
                  No holds on this order. Other orders&apos; holds still limit
                  what fulfillment can post.
                </p>
              ) : (
                <>
                  {(reservations.data ?? []).map((hold: OrderReservation) => (
                    <div
                      key={hold.id}
                      className="flex flex-wrap items-center gap-2 border-b py-2"
                    >
                      <Badge variant={statusVariant(hold.status)}>
                        {hold.status}
                      </Badge>
                      <span>
                        {hold.device_id
                          ? `Device ${hold.device_id.slice(0, 8)}`
                          : `${hold.quantity} units`}
                      </span>
                      <span className="text-muted-foreground">
                        {hold.location_code ?? hold.location_id}
                        {hold.expires_at
                          ? ` · expires ${formatQatar(hold.expires_at)} Qatar`
                          : " · no expiry"}
                      </span>
                      {hold.status === "released" && hold.release_reason ? (
                        <span className="text-muted-foreground">
                          · {hold.release_reason}
                        </span>
                      ) : null}
                      {canReserve && hold.status === "active" ? (
                        <span className="flex gap-2">
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={release.isPending || reason.trim() === ""}
                            onClick={() => release.mutate(hold.id)}
                          >
                            Release
                          </Button>
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={extend.isPending || reason.trim() === ""}
                            onClick={() => extend.mutate(hold.id)}
                          >
                            Extend
                          </Button>
                        </span>
                      ) : null}
                    </div>
                  ))}
                </>
              )}
            </div>
          </QueryGate>
          {canReserve ? (
            <div className="flex flex-col gap-3">
              <div className="grid gap-3">
                {work.lines
                  .filter((line) => line.kind !== "service")
                  .map((line) => (
                    <Field key={line.id}>
                      <FieldLabel htmlFor={`reserve-${line.id}`}>
                        {line.item_name} · remaining {line.remaining_quantity}{" "}
                        {line.kind === "device"
                          ? "(tick 1 to hold this exact device)"
                          : (line.base_unit_symbol ?? "")}
                      </FieldLabel>
                      <Input
                        id={`reserve-${line.id}`}
                        inputMode="decimal"
                        placeholder={
                          line.kind === "device" ? "1 to hold" : "quantity"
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
                  Optional expiry, Asia/Qatar time (no default)
                </FieldLabel>
                <Input
                  id="reserve-expires"
                  type="datetime-local"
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
                  value={reason}
                  onChange={(event) => setReason(event.target.value)}
                  placeholder="Why is this hold changing?"
                />
              </Field>
              <Button
                disabled={reserve.isPending}
                onClick={() => reserve.mutate()}
              >
                {reserve.isPending ? "Holding…" : "Reserve entered quantities"}
              </Button>
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">
              Only owners and accountants can reserve, release, or extend holds.
            </p>
          )}
        </div>
      </CardContent>
    </Card>
  )
}
