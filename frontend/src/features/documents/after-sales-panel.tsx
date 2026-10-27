import { useEffect, useMemo, useRef, useState } from "react"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { useBusinessMutation as useMutation } from "@/lib/use-business-mutation"
import { toast } from "sonner"

import { AppSelect } from "@/components/app-select"
import { ErrorAlert } from "@/components/query-state"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Badge } from "@/components/ui/badge"
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyTitle,
} from "@/components/ui/empty"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Field, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { SectionTitle } from "@/components/workspace-heading"
import {
  createFulfillment,
  fetchFulfillmentPreview,
  fetchFulfillments,
  transitionFulfillment,
} from "@/lib/api"
import { newIdempotencyKey } from "@/lib/idempotency"
import { formatShop } from "@/lib/qatar"
import { keys } from "@/lib/query-keys"
import { fulfillmentCreateReason } from "@/features/invoices/invoice-actions"
import type {
  FulfillmentEligibleLine,
  FulfillmentMode,
  FulfillmentRecord,
  LineIdentityView,
} from "@/lib/types"

function titleCase(value: string) {
  return value
    .split("_")
    .map((part) => `${part.slice(0, 1).toUpperCase()}${part.slice(1)}`)
    .join(" ")
}

function lineLabel(line: {
  line_kind: string
  line_no: number
  identity: LineIdentityView
}) {
  if (line.line_kind === "service") {
    return line.identity.service_name ?? `Service line ${line.line_no}`
  }
  const item = line.identity.variant_name ?? `Item line ${line.line_no}`
  const identifier = line.identity.imeis[0] ?? line.identity.serial
  return identifier ? `${item} · ${identifier}` : item
}

function nextStatuses(record: FulfillmentRecord): string[] {
  const key = `${record.mode}:${record.status}`
  const transitions: Record<string, string[]> = {
    "pickup:pending": ["ready", "cancelled"],
    "pickup:ready": ["collected", "cancelled"],
    "delivery:pending": ["ready", "cancelled"],
    "delivery:ready": ["out_for_delivery", "cancelled"],
    "delivery:out_for_delivery": ["delivered", "cancelled"],
    "immediate_service:pending": ["completed", "cancelled"],
  }
  return transitions[key] ?? []
}

function availableForMode(
  line: FulfillmentEligibleLine,
  mode: FulfillmentMode
) {
  return mode === "immediate_service"
    ? line.line_kind === "service"
    : line.line_kind !== "service"
}

/**
 * Operational fulfillment history for a sale. The page's Actions menu opens
 * the new-record form through `creating`; return and replacement-sale
 * actions live in that menu, not here.
 */
export function AfterSalesPanel({
  documentId,
  creating,
  onCreatingChange: setCreating,
}: {
  documentId: string
  creating: boolean
  onCreatingChange: (creating: boolean) => void
}) {
  const queryClient = useQueryClient()
  const workspace = useQuery({
    queryKey: keys.fulfillments(documentId),
    queryFn: () => fetchFulfillments(documentId),
  })
  const headingRef = useRef<HTMLHeadingElement>(null)
  const formRef = useRef<HTMLDivElement>(null)
  const wasCreating = useRef(creating)
  useEffect(() => {
    if (creating && !wasCreating.current) {
      formRef.current?.scrollIntoView?.({ block: "nearest" })
      formRef.current
        ?.querySelector<HTMLElement>("#fulfillment-mode")
        ?.focus({ preventScroll: true })
    } else if (!creating && wasCreating.current) {
      headingRef.current?.focus({ preventScroll: true })
    }
    wasCreating.current = creating
  }, [creating])
  const [mode, setMode] = useState<FulfillmentMode>("pickup")
  const [address, setAddress] = useState("")
  const [notes, setNotes] = useState("")
  const [quantities, setQuantities] = useState<Record<number, string>>({})
  const [previewId, setPreviewId] = useState("")
  const createAttempt = useRef<{
    fingerprint: string
    request: Parameters<typeof createFulfillment>[1]
  } | null>(null)
  const transitionAttempt = useRef<{
    fingerprint: string
    request: Parameters<typeof transitionFulfillment>[1]
  } | null>(null)
  const preview = useQuery({
    queryKey: keys.fulfillmentPreview(previewId),
    queryFn: () => fetchFulfillmentPreview(previewId),
    enabled: Boolean(previewId),
  })
  const modeOptions = useMemo(() => {
    const result = [{ value: "pickup", label: "Pickup" }]
    if (workspace.data?.delivery_enabled) {
      result.push({ value: "delivery", label: "Delivery" })
    }
    if (workspace.data?.immediate_services_enabled) {
      result.push({ value: "immediate_service", label: "Service (no stock)" })
    }
    return result
  }, [workspace.data])
  const eligible = (workspace.data?.eligible_lines ?? []).filter(
    (line) =>
      availableForMode(line, mode) && Number(line.remaining_quantity) > 0
  )
  const create = useMutation({
    mutationFn: () => {
      const operation = {
        mode,
        address: mode === "delivery" ? address : undefined,
        notes,
        lines: eligible
          .filter((line) => Number(quantities[line.line_no] ?? 0) > 0)
          .map((line) => ({
            line_no: line.line_no,
            quantity: quantities[line.line_no],
          })),
      }
      const fingerprint = JSON.stringify(operation)
      if (createAttempt.current?.fingerprint !== fingerprint) {
        createAttempt.current = {
          fingerprint,
          request: {
            idempotency_key: newIdempotencyKey("ff"),
            ...operation,
          },
        }
      }
      return createFulfillment(documentId, createAttempt.current.request)
    },
    onSuccess: () => {
      createAttempt.current = null
      toast.success("Delivery or pickup record saved")
      setCreating(false)
      setAddress("")
      setNotes("")
      setQuantities({})
      void queryClient.invalidateQueries({
        queryKey: keys.fulfillments(documentId),
      })
    },
  })
  const transition = useMutation({
    mutationFn: ({
      record,
      status,
    }: {
      record: FulfillmentRecord
      status: string
    }) => {
      const operation = {
        fulfillment_id: record.id,
        expected_version: record.version,
        status,
      }
      const fingerprint = JSON.stringify(operation)
      if (transitionAttempt.current?.fingerprint !== fingerprint) {
        transitionAttempt.current = {
          fingerprint,
          request: {
            idempotency_key: newIdempotencyKey("fft"),
            expected_version: operation.expected_version,
            status: operation.status,
          },
        }
      }
      return transitionFulfillment(record.id, transitionAttempt.current.request)
    },
    onSuccess: () => {
      transitionAttempt.current = null
      toast.success("Status updated")
      void queryClient.invalidateQueries({
        queryKey: keys.fulfillments(documentId),
      })
    },
  })

  if (workspace.isPending) {
    return (
      <p className="text-sm text-muted-foreground">
        Loading delivery and return history…
      </p>
    )
  }
  if (workspace.error) return <ErrorAlert error={workspace.error} />
  if (!workspace.data) return null
  const canCreate =
    fulfillmentCreateReason({ state: "ready", workspace: workspace.data }) ===
    null

  return (
    <section
      className="no-print flex max-w-[60rem] flex-col gap-4"
      aria-labelledby="after-sales-title"
    >
      <div>
        <SectionTitle
          ref={headingRef}
          id="after-sales-title"
          tabIndex={-1}
          size="sm"
          className="outline-none"
        >
          Delivery, pickup and returns
        </SectionTitle>
        <p className="mt-1 text-sm text-muted-foreground">
          History only. Payment, stock and returns are recorded separately.
        </p>
      </div>

      {!workspace.data.delivery_enabled ? (
        <Alert>
          <AlertTitle>Delivery controls are off</AlertTitle>
          <AlertDescription>
            Pickup and service records are still available. Turn on Delivery in
            Settings if your shop offers it.
          </AlertDescription>
        </Alert>
      ) : null}

      {workspace.data.sale_status === "reversed" ? (
        <Alert>
          <AlertTitle>Sale cancelled</AlertTitle>
          <AlertDescription>
            You can still read the history. New records and status changes are
            turned off.
          </AlertDescription>
        </Alert>
      ) : null}

      {creating && canCreate ? (
        <Card ref={formRef}>
          <CardHeader>
            <CardTitle>New delivery or pickup record</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="flex flex-col gap-4">
              <Field>
                <FieldLabel htmlFor="fulfillment-mode">Mode</FieldLabel>
                <AppSelect
                  id="fulfillment-mode"
                  value={mode}
                  onChange={(value) => {
                    setMode(value as FulfillmentMode)
                    setQuantities({})
                  }}
                  placeholder="Choose mode"
                  options={modeOptions}
                />
              </Field>
              {mode === "delivery" ? (
                <Field>
                  <FieldLabel htmlFor="fulfillment-address">
                    Delivery address
                  </FieldLabel>
                  <Textarea
                    id="fulfillment-address"
                    value={address}
                    onChange={(event) => setAddress(event.target.value)}
                  />
                </Field>
              ) : null}
              <div className="grid gap-3 sm:grid-cols-2">
                {eligible.map((line) => (
                  <Field key={line.document_line_id}>
                    <FieldLabel htmlFor={`fulfillment-line-${line.line_no}`}>
                      {lineLabel(line)} · up to {line.remaining_quantity}
                    </FieldLabel>
                    {line.line_kind === "device" ? (
                      <Button
                        id={`fulfillment-line-${line.line_no}`}
                        type="button"
                        variant={
                          quantities[line.line_no] === "1"
                            ? "default"
                            : "outline"
                        }
                        aria-pressed={quantities[line.line_no] === "1"}
                        onClick={() =>
                          setQuantities((current) => ({
                            ...current,
                            [line.line_no]:
                              current[line.line_no] === "1" ? "" : "1",
                          }))
                        }
                      >
                        {quantities[line.line_no] === "1"
                          ? "Device selected"
                          : "Include whole device"}
                      </Button>
                    ) : (
                      <Input
                        id={`fulfillment-line-${line.line_no}`}
                        inputMode="decimal"
                        value={quantities[line.line_no] ?? ""}
                        onChange={(event) =>
                          setQuantities((current) => ({
                            ...current,
                            [line.line_no]: event.target.value,
                          }))
                        }
                        placeholder="0"
                      />
                    )}
                  </Field>
                ))}
              </div>
              <Field>
                <FieldLabel htmlFor="fulfillment-notes">Staff note</FieldLabel>
                <Textarea
                  id="fulfillment-notes"
                  value={notes}
                  onChange={(event) => setNotes(event.target.value)}
                  maxLength={1000}
                />
              </Field>
              {create.error ? <ErrorAlert error={create.error} /> : null}
              <Button
                type="button"
                disabled={
                  create.isPending ||
                  (mode === "delivery" && !address.trim()) ||
                  !eligible.some(
                    (line) => Number(quantities[line.line_no] ?? 0) > 0
                  )
                }
                onClick={() => create.mutate()}
              >
                Save record
              </Button>
              <Button
                type="button"
                variant="outline"
                disabled={create.isPending}
                onClick={() => setCreating(false)}
              >
                Close form
              </Button>
            </div>
          </CardContent>
        </Card>
      ) : null}

      {transition.error ? <ErrorAlert error={transition.error} /> : null}
      <div className="grid gap-4 lg:grid-cols-2">
        {workspace.data.records.map((record) => (
          <Card key={record.id}>
            <CardHeader>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <CardTitle>{titleCase(record.mode)}</CardTitle>
                <Badge variant="outline">{titleCase(record.status)}</Badge>
              </div>
              <p className="text-sm text-muted-foreground">
                Version {record.version}
              </p>
            </CardHeader>
            <CardContent>
              <div className="flex flex-col gap-4">
                <ul className="flex flex-col gap-1 text-sm">
                  {record.lines.map((line) => (
                    <li key={line.document_line_id}>
                      {lineLabel(line)} · {line.quantity}
                    </li>
                  ))}
                </ul>
                {record.address_snapshot ? (
                  <p className="text-sm whitespace-pre-wrap">
                    {record.address_snapshot}
                  </p>
                ) : null}
                <ol className="flex flex-col gap-2 border-s ps-4 text-sm">
                  {record.events.map((event, index) => (
                    <li key={`${event.created_at}-${index}`}>
                      <span className="font-medium">
                        {titleCase(event.to_status)}
                      </span>
                      <span className="text-muted-foreground">
                        {" "}
                        · {formatShop(event.created_at)}
                      </span>
                    </li>
                  ))}
                </ol>
                <div className="flex flex-wrap gap-2">
                  {nextStatuses(record)
                    .filter(
                      (status) =>
                        workspace.data.sale_status === "posted" ||
                        status === "cancelled"
                    )
                    .map((status) => (
                      <Button
                        key={status}
                        type="button"
                        size="sm"
                        variant={status === "cancelled" ? "outline" : "default"}
                        disabled={transition.isPending}
                        onClick={() => transition.mutate({ record, status })}
                      >
                        Mark {titleCase(status)}
                      </Button>
                    ))}
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => setPreviewId(record.id)}
                  >
                    Local preview
                  </Button>
                </div>
              </div>
            </CardContent>
          </Card>
        ))}
      </div>
      {!workspace.data.records.length ? (
        <Empty kind="nothing-yet" variant="compact">
          <EmptyHeader>
            <EmptyTitle>No delivery or pickup records yet</EmptyTitle>
            <EmptyDescription>
              Delivery, pickup and service records appear here once they are
              saved.
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : null}
      {previewId && preview.data ? (
        <Alert>
          <AlertTitle>{preview.data.notification_subject}</AlertTitle>
          <AlertDescription>
            <div className="flex flex-col gap-2">
              <p>{preview.data.notification_body}</p>
              <p className="font-medium">Preview only · nothing was sent</p>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => setPreviewId("")}
              >
                Close preview
              </Button>
            </div>
          </AlertDescription>
        </Alert>
      ) : null}
    </section>
  )
}
