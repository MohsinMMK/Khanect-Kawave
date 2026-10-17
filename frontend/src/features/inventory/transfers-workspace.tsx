import { useRetainedPostingGuard } from "@/components/command-palette/retained-posting-guard"
import { businessQueryKey } from "@/lib/session-runtime"
import { RecordPanel } from "@/components/ui/record-panel"
import { SectionTitle } from "@/components/workspace-heading"
import { useEffect, useRef, useState } from "react"
import { toast } from "sonner"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { useBusinessMutation as useMutation } from "@/lib/use-business-mutation"

import { WorkspaceToolbar } from "@/components/workspace-toolbar"
import { FormSheet } from "@/components/form-sheet"
import { StepContinue, StepFlow, StepPanel } from "@/components/step-flow"
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyTitle,
} from "@/components/ui/empty"
import { PeriodField } from "@/components/period-field"
import { AppSelect } from "@/components/app-select"
import { ErrorAlert, QueryGate } from "@/components/query-state"
import { RecordsTable } from "@/components/records-table"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { useAuth } from "@/lib/auth"
import { can } from "@/lib/permissions"
import {
  cancelTransfer,
  createTransfer,
  dispatchTransfer,
  fetchInventoryLocations,
  fetchTransfer,
  fetchTransfers,
  fetchVariants,
  fetchDevices,
  lossTransfer,
  receiveTransfer,
  returnTransfer,
} from "@/lib/api"
import { ApiRequestError, isDefiniteRejection } from "@/lib/http"
import { newIdempotencyKey } from "@/lib/idempotency"
import { keys, refreshAfterPosting } from "@/lib/query-keys"
import { deviceStatusLabel } from "@/lib/staff-labels"
import type { InventoryTransfer } from "@/lib/types"
import { UNCERTAIN_OUTCOME_MESSAGE } from "@/lib/plain-messages"
import { locationLabel } from "@/lib/location-label"
import { Link, useNavigate } from "@tanstack/react-router"

const TRANSFER_STATUS_LABELS: Record<string, string> = {
  draft: "Draft",
  dispatched: "On its way",
  partially_received: "Partly received",
  received: "Received",
  closed: "Closed",
  cancelled: "Discarded",
}

function transferStatusLabel(status: string) {
  return TRANSFER_STATUS_LABELS[status] ?? "Unknown status"
}

function requestErrorMessage(error: unknown, fallback: string) {
  if (error instanceof ApiRequestError) return error.message
  if (error instanceof Error) return error.message
  return fallback
}

const LOSS_REASONS = [
  { value: "loss", label: "Loss" },
  { value: "damage", label: "Damage" },
  { value: "other", label: "Other (note required)" },
]

function remaining(line: {
  dispatched_quantity: string
  received_quantity: string
  returned_quantity: string
  lost_quantity: string
}) {
  const value =
    Number(line.dispatched_quantity) -
    Number(line.received_quantity) -
    Number(line.returned_quantity) -
    Number(line.lost_quantity)
  return value.toFixed(4)
}

type MovementCommand = {
  transferId: string
  uncertain: boolean
} & (
  | {
      action: "receive" | "return"
      payload: Parameters<typeof receiveTransfer>[1]
    }
  | { action: "loss"; payload: Parameters<typeof lossTransfer>[1] }
)

export function TransfersWorkspace({
  createRequested = false,
}: {
  createRequested?: boolean
}) {
  const { user } = useAuth()
  const queryClient = useQueryClient()
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [draftOpen, setDraftOpen] = useState(false)
  const navigate = useNavigate()
  // The phone dock's New transfer arrives as ?create=true.
  useEffect(() => {
    if (!createRequested) return
    let active = true
    queueMicrotask(() => {
      if (!active) return
      setDraftOpen(true)
      void navigate({
        to: "/transfers",
        search: { create: undefined },
        replace: true,
      })
    })
    return () => {
      active = false
    }
  }, [createRequested, navigate])
  const [sourceId, setSourceId] = useState("")
  const [destId, setDestId] = useState("")
  const [note, setNote] = useState("")
  const [draftLines, setDraftLines] = useState([
    { variant_id: "", device_id: "", quantity: "" },
  ])
  const draftCommand = useRef<Parameters<typeof createTransfer>[0] | null>(null)
  const draftOutcomeUnknown = useRef(false)
  const movementCommand = useRef<MovementCommand | null>(null)
  const [draftUncertain, setDraftUncertain] = useState(false)
  const [movementUncertain, setMovementUncertain] = useState(false)
  const [retainedAction, setRetainedAction] = useState<
    MovementCommand["action"] | null
  >(null)
  useRetainedPostingGuard(
    () => draftCommand.current !== null || movementCommand.current !== null
  )
  const [legQty, setLegQty] = useState<Record<string, string>>({})
  // Idempotency keys persist per transfer + action until that action
  // succeeds. If a movement commits but its response is lost, retrying
  // unchanged inputs reuses the key and replays instead of double-posting.
  // Success clears the key, so the next attempt is a new operation.
  const [opKeys, setOpKeys] = useState<Record<string, string>>({})
  const opKey = (transferId: string, action: string, prefix: string) => {
    const slot = `${transferId}:${action}`
    const existing = opKeys[slot]
    if (existing) return existing
    const fresh = newIdempotencyKey(prefix)
    setOpKeys((current) =>
      current[slot] ? current : { ...current, [slot]: fresh }
    )
    return fresh
  }
  const clearOpKey = (transferId: string, action: string) =>
    setOpKeys((current) => {
      const slot = `${transferId}:${action}`
      if (!(slot in current)) return current
      const next = { ...current }
      delete next[slot]
      return next
    })
  const [lossPeriod, setLossPeriod] = useState("")
  const [lossReason, setLossReason] = useState("loss")
  const [lossNote, setLossNote] = useState("")
  // Draft errors show in the New transfer sheet; send, receive, return,
  // loss and discard errors show on the page beside the transfer detail.
  const [draftError, setDraftError] = useState<string | null>(null)
  const [actionError, setActionError] = useState<string | null>(null)

  const canUse = user?.role === "owner" || user?.role === "accountant"
  // Reading transfers follows the role; creating, sending, receiving and
  // returning them follow the per-person stock permission.
  const canManage = can(user, "stock_manage")
  const list = useQuery({
    queryKey: keys.transfers,
    queryFn: fetchTransfers,
    enabled: canUse,
  })
  const locations = useQuery({
    queryKey: keys.inventoryLocations,
    queryFn: fetchInventoryLocations,
    enabled: canUse,
  })
  const variants = useQuery({
    queryKey: keys.variants,
    queryFn: () => fetchVariants(),
    enabled: canUse,
  })
  const devices = useQuery({
    queryKey: businessQueryKey(["devices", "transfer-choices"]),
    queryFn: () => fetchDevices(),
    enabled: canUse,
  })
  const detail = useQuery({
    queryKey: keys.transfer(selectedId ?? "none"),
    queryFn: () => fetchTransfer(selectedId ?? ""),
    enabled: canUse && selectedId !== null,
  })

  const invalidate = async (id?: string) => {
    await queryClient.invalidateQueries({ queryKey: keys.transfers })
    if (id) await queryClient.invalidateQueries({ queryKey: keys.transfer(id) })
  }

  // Dispatch, receive, return and loss move stock, so refresh everything stock
  // touches (including the device picker, which would otherwise show a
  // received device at its old location), not only the transfer registers.
  // The inventory prefix already covers the transfer list and detail.
  // The returned transfer is shown at once, so its actions match its new
  // status; the wider refresh is not awaited, so controls unlock meanwhile.
  const refreshAfterMovement = (transfer: InventoryTransfer, what: string) => {
    queryClient.setQueryData(keys.transfer(transfer.id), transfer)
    void refreshAfterPosting(queryClient).then((refreshed) => {
      if (!refreshed)
        toast.warning(`${what} Reload the page to see the latest details.`)
    })
  }

  const failDraft = (error: unknown, fallback: string) =>
    setDraftError(requestErrorMessage(error, fallback))
  const failAction = (error: unknown, fallback: string) =>
    setActionError(requestErrorMessage(error, fallback))
  const resetDraft = () => {
    setSourceId("")
    setDestId("")
    setNote("")
    setDraftLines([{ variant_id: "", device_id: "", quantity: "" }])
    setDraftError(null)
  }

  const buildDraftCommand = (): Parameters<typeof createTransfer>[0] => {
    if (!sourceId || !destId)
      throw new Error("Choose the From and To locations.")
    const lines: {
      variant_id: string
      device_id?: string
      quantity: string
    }[] = []
    draftLines.forEach((line, index) => {
      const touched =
        line.variant_id.trim() !== "" ||
        line.device_id.trim() !== "" ||
        line.quantity.trim() !== ""
      if (!touched) return
      if (!line.variant_id.trim() || !line.quantity.trim()) {
        throw new Error(
          `Row ${index + 1} is incomplete: enter both the item and the quantity.`
        )
      }
      lines.push({
        variant_id: line.variant_id.trim(),
        device_id: line.device_id.trim() || undefined,
        quantity: line.quantity.trim(),
      })
    })
    if (lines.length === 0) throw new Error("Enter at least one transfer line.")
    return {
      source_location_id: sourceId,
      dest_location_id: destId,
      note: note.trim() || undefined,
      idempotency_key: newIdempotencyKey("tr"),
      lines,
    }
  }

  const create = useMutation({
    mutationFn: async (command: Parameters<typeof createTransfer>[0]) => {
      const transfer = await createTransfer(command)
      if (!transfer?.id) throw new Error(UNCERTAIN_OUTCOME_MESSAGE)
      return transfer
    },
    onSuccess: async (transfer) => {
      draftCommand.current = null
      draftOutcomeUnknown.current = false
      setDraftUncertain(false)
      resetDraft()
      setDraftOpen(false)
      setSelectedId(transfer.id)
      await invalidate(transfer.id)
    },
    onError: (error) => {
      const keepCommand =
        draftOutcomeUnknown.current || !isDefiniteRejection(error)
      draftOutcomeUnknown.current = keepCommand
      setDraftUncertain(keepCommand)
      if (!keepCommand) draftCommand.current = null
      failDraft(error, "Could not create transfer.")
    },
  })

  function submitDraft() {
    if (create.isPending || movementCommand.current) return
    try {
      const command = draftCommand.current ?? buildDraftCommand()
      draftCommand.current = command
      create.mutate(command)
    } catch (error) {
      failDraft(error, "Check transfer details.")
    }
  }

  const legLines = (transfer: InventoryTransfer) =>
    transfer.lines.flatMap((line) => {
      const entered = (legQty[line.id] ?? "").trim()
      if (!entered) return []
      return [
        {
          variant_id: line.variant_id,
          device_id: line.device_id,
          quantity: entered,
        },
      ]
    })

  const dispatch = useMutation({
    mutationFn: (transfer: InventoryTransfer) =>
      dispatchTransfer(transfer.id, {
        idempotency_key: opKey(transfer.id, "dispatch", "tr-d"),
      }),
    onSuccess: (transfer) => {
      setActionError(null)
      clearOpKey(transfer.id, "dispatch")
      refreshAfterMovement(transfer, "Transfer sent.")
    },
    onError: (error) => failAction(error, "Could not send the transfer."),
  })
  const movement = useMutation({
    mutationFn: async (command: MovementCommand) => {
      const transfer =
        command.action === "loss"
          ? await lossTransfer(command.transferId, command.payload)
          : command.action === "receive"
            ? await receiveTransfer(command.transferId, command.payload)
            : await returnTransfer(command.transferId, command.payload)
      if (!transfer?.id) throw new Error(UNCERTAIN_OUTCOME_MESSAGE)
      return transfer
    },
    onSuccess: (transfer) => {
      movementCommand.current = null
      setMovementUncertain(false)
      setRetainedAction(null)
      setActionError(null)
      setLegQty({})
      refreshAfterMovement(transfer, "Transfer updated.")
    },
    onError: (error) => {
      const command = movementCommand.current
      const keepCommand =
        Boolean(command?.uncertain) || !isDefiniteRejection(error)
      if (command) command.uncertain = keepCommand
      if (!keepCommand) {
        movementCommand.current = null
        setRetainedAction(null)
      }
      setMovementUncertain(keepCommand)
      failAction(error, "Could not update the transfer.")
    },
  })

  function submitMovement(
    action: MovementCommand["action"],
    transfer: InventoryTransfer
  ) {
    if (movement.isPending || draftCommand.current || movementCommand.current)
      return
    const lines = legLines(transfer)
    if (lines.length === 0) {
      failAction(
        new Error("Enter a quantity for each line."),
        "Check the quantities."
      )
      return
    }
    if (
      action === "loss" &&
      (!lossPeriod || (lossReason === "other" && !lossNote.trim()))
    ) {
      failAction(
        new Error("Choose an open accounting period and add a note for Other."),
        "Check loss details."
      )
      return
    }
    const command: MovementCommand =
      action === "loss"
        ? {
            action,
            transferId: transfer.id,
            uncertain: false,
            payload: {
              idempotency_key: newIdempotencyKey("tr-l"),
              period_id: lossPeriod,
              reason_code: lossReason,
              note: lossNote.trim() || undefined,
              lines,
            },
          }
        : {
            action,
            transferId: transfer.id,
            uncertain: false,
            payload: {
              idempotency_key: newIdempotencyKey(
                action === "receive" ? "tr-r" : "tr-t"
              ),
              lines,
            },
          }
    movementCommand.current = command
    setRetainedAction(action)
    movement.mutate(command)
  }

  const cancel = useMutation({
    mutationFn: (transfer: InventoryTransfer) => cancelTransfer(transfer.id),
    onSuccess: async (transfer) => {
      setActionError(null)
      await invalidate(transfer.id)
    },
    onError: (error) => failAction(error, "Could not discard the draft."),
  })
  const postingLocked =
    create.isPending ||
    draftUncertain ||
    movement.isPending ||
    movementUncertain

  if (!canUse) {
    return (
      <Empty kind="read-only" className="min-h-64">
        <EmptyHeader>
          <EmptyTitle>Transfers are restricted</EmptyTitle>
          <EmptyDescription>
            Owner or accountant access is required. Cashiers have no transfer
            access.
          </EmptyDescription>
        </EmptyHeader>
      </Empty>
    )
  }

  const locationName = (id: string) => {
    const found = (locations.data ?? []).find((location) => location.id === id)
    return found ? locationLabel(found) : "Unknown location"
  }
  const itemName = (variantId: string) =>
    variants.data?.find((variant) => variant.id === variantId)?.name ??
    "Unknown item"
  const selectable = (locations.data ?? []).filter(
    (location) => location.id !== "loc_transit"
  )
  // A transfer needs two real locations; until then, point to Settings.
  const needsSecondLocation =
    locations.isSuccess &&
    selectable.filter((location) => location.is_active).length < 2
  const transfer = detail.data
  const settled =
    transfer?.status === "received" ||
    transfer?.status === "closed" ||
    transfer?.status === "cancelled"
  const routeValid = Boolean(sourceId && destId)
  // A touched row missing its item or quantity blocks Lines: Review must
  // never show a partial draft that posting would reject.
  const touchedDraftLines = draftLines.filter(
    (line) =>
      line.variant_id.trim() !== "" ||
      line.device_id.trim() !== "" ||
      line.quantity.trim() !== ""
  )
  const draftDirty = Boolean(
    sourceId || destId || note.trim() || touchedDraftLines.length > 0
  )
  const draftLinesValid =
    touchedDraftLines.length > 0 &&
    touchedDraftLines.every(
      (line) => line.variant_id.trim() !== "" && line.quantity.trim() !== ""
    )

  return (
    <div className="flex min-w-0 flex-col gap-6">
      <WorkspaceToolbar
        title="Transfers"
        primaryAction={
          canManage && locations.isSuccess && !needsSecondLocation
            ? {
                label: "New transfer",
                shortLabel: "New",
                onClick: () => setDraftOpen(true),
              }
            : null
        }
      />

      {actionError ? (
        <Alert variant="destructive">
          <AlertTitle>Transfer action failed</AlertTitle>
          <AlertDescription>{actionError}</AlertDescription>
        </Alert>
      ) : null}

      {(draftUncertain && !draftOpen) || movementUncertain ? (
        <Alert variant="warning">
          <AlertTitle>We couldn't confirm the transfer was saved</AlertTitle>
          <AlertDescription>
            Try again before leaving — it won't be saved twice.
            {retainedAction ? (
              <Button
                type="button"
                disabled={movement.isPending}
                onClick={() => {
                  if (movementCommand.current && !movement.isPending)
                    movement.mutate(movementCommand.current)
                }}
              >
                Retry {retainedAction}
              </Button>
            ) : null}
          </AlertDescription>
        </Alert>
      ) : null}

      {!canManage ? null : needsSecondLocation ? (
        <Empty kind="nothing-yet" className="min-h-48">
          <EmptyHeader>
            <EmptyTitle>Add a second location first</EmptyTitle>
            <EmptyDescription>
              Transfers move stock between two locations, and this shop has one.
              Add another in{" "}
              <Link
                to="/settings"
                search={{ section: "locations" }}
                className="font-medium text-primary underline-offset-4 hover:underline focus-visible:underline"
              >
                Settings › Locations
              </Link>
              .
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : (
        <FormSheet
          // A ?create=true open waits for locations, so a one-location shop
          // never sees the sheet flash open and vanish.
          open={draftOpen && locations.isSuccess}
          onOpenChange={setDraftOpen}
          title="New transfer"
          size="xl"
          // An unconfirmed save holds the sheet open for the identical retry.
          pending={create.isPending || draftUncertain}
          dirty={draftDirty}
          onDiscard={resetDraft}
          showMobileClose={!create.isPending && !draftUncertain}
          mobileClosePlacement="header"
          footer={null}
        >
          <div className="flex flex-col gap-4">
            {draftError ? (
              <Alert variant="destructive">
                <AlertTitle>Could not save the draft</AlertTitle>
                <AlertDescription>{draftError}</AlertDescription>
              </Alert>
            ) : null}
            {draftUncertain ? (
              <Alert variant="warning">
                <AlertTitle>
                  We couldn't confirm the transfer was saved
                </AlertTitle>
                <AlertDescription>
                  Try again before leaving — it won't be saved twice.
                </AlertDescription>
              </Alert>
            ) : null}
            <StepFlow
              pending={postingLocked}
              steps={[
                {
                  title: "From and to",
                  description: "Choose the two locations and an optional note.",
                  valid: routeValid,
                  hint: "Choose where the stock is moving from and to.",
                  inlineNavigation: true,
                },
                {
                  title: "Items",
                  description: "Enter the stock to move.",
                  valid: draftLinesValid,
                  hint: "Enter at least one item with a quantity.",
                  inlineNavigation: true,
                },
                {
                  title: "Review",
                  description: "Check the draft before creating it.",
                },
              ]}
              finalAction={
                <Button
                  type="button"
                  onClick={submitDraft}
                  disabled={
                    create.isPending || movement.isPending || movementUncertain
                  }
                >
                  {create.isPending
                    ? "Creating"
                    : draftUncertain
                      ? "Try again"
                      : "Save draft"}
                </Button>
              }
            >
              <StepPanel step={0}>
                <FieldGroup
                  density="form"
                  className="grid @3xl/form-sheet:grid-cols-3"
                >
                  <Field>
                    <FieldLabel htmlFor="transfer-source">From</FieldLabel>
                    <AppSelect
                      id="transfer-source"
                      value={sourceId}
                      onChange={(value) => {
                        setSourceId(value)
                        setDraftLines((current) =>
                          current.map((line) => ({ ...line, device_id: "" }))
                        )
                      }}
                      placeholder="From location"
                      options={selectable.map((location) => ({
                        value: location.id,
                        label: locationLabel(location),
                      }))}
                    />
                  </Field>
                  <Field>
                    <FieldLabel htmlFor="transfer-dest">To</FieldLabel>
                    <AppSelect
                      id="transfer-dest"
                      value={destId}
                      onChange={setDestId}
                      placeholder="To location"
                      options={selectable.map((location) => ({
                        value: location.id,
                        label: locationLabel(location),
                      }))}
                    />
                  </Field>
                  <Field>
                    <FieldLabel htmlFor="transfer-note">
                      Note (optional)
                    </FieldLabel>
                    <Input
                      id="transfer-note"
                      value={note}
                      onChange={(event) => setNote(event.target.value)}
                      maxLength={500}
                    />
                  </Field>
                </FieldGroup>
                <StepContinue />
              </StepPanel>
              <StepPanel step={1}>
                {variants.isError || devices.isError ? (
                  <ErrorAlert
                    title="Transfer items unavailable"
                    error={variants.error ?? devices.error}
                    onRetry={() => {
                      void variants.refetch()
                      void devices.refetch()
                    }}
                  />
                ) : null}
                {draftLines.map((line, index) => (
                  <div
                    key={index}
                    className="grid min-w-0 items-end gap-4 @xl/form-sheet:grid-cols-2 @3xl/form-sheet:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_7rem_auto]"
                  >
                    <Field>
                      <FieldLabel htmlFor={`transfer-variant-${index}`}>
                        Item {index + 1}
                      </FieldLabel>
                      <AppSelect
                        id={`transfer-variant-${index}`}
                        value={line.variant_id}
                        placeholder={
                          variants.isPending ? "Loading items…" : "Choose item"
                        }
                        disabled={variants.isPending || variants.isError}
                        options={(variants.data ?? [])
                          .filter((variant) => variant.is_active)
                          .map((variant) => ({
                            value: variant.id,
                            label: `${variant.name} · ${variant.sku}`,
                          }))}
                        onChange={(value) =>
                          setDraftLines((current) =>
                            current.map((row, rowIndex) =>
                              rowIndex === index
                                ? { ...row, variant_id: value, device_id: "" }
                                : row
                            )
                          )
                        }
                      />
                    </Field>
                    <Field>
                      <FieldLabel htmlFor={`transfer-device-${index}`}>
                        Device {index + 1}
                      </FieldLabel>
                      <AppSelect
                        id={`transfer-device-${index}`}
                        value={line.device_id}
                        placeholder="Select device"
                        disabled={
                          !sourceId ||
                          !line.variant_id ||
                          devices.isPending ||
                          devices.isError ||
                          variants.data?.find(
                            (variant) => variant.id === line.variant_id
                          )?.tracking_mode !== "serialized"
                        }
                        options={(devices.data ?? [])
                          .filter(
                            (device) =>
                              device.variant_id === line.variant_id &&
                              device.location_id === sourceId
                          )
                          .map((device) => ({
                            value: device.id,
                            label: `${device.identifiers.map((identifier) => identifier.value).join(" · ") || "No IMEI or serial number"} · ${deviceStatusLabel(device.status)}`,
                          }))}
                        onChange={(value) =>
                          setDraftLines((current) =>
                            current.map((row, rowIndex) =>
                              rowIndex === index
                                ? { ...row, device_id: value }
                                : row
                            )
                          )
                        }
                      />
                    </Field>
                    <Field>
                      <FieldLabel htmlFor={`transfer-quantity-${index}`}>
                        Quantity {index + 1}
                      </FieldLabel>
                      <Input
                        id={`transfer-quantity-${index}`}
                        aria-label={`Quantity row ${index + 1}`}
                        placeholder="Quantity"
                        inputMode="decimal"
                        value={line.quantity}
                        onChange={(event) =>
                          setDraftLines((current) =>
                            current.map((row, rowIndex) =>
                              rowIndex === index
                                ? { ...row, quantity: event.target.value }
                                : row
                            )
                          )
                        }
                      />
                    </Field>
                    <Button
                      type="button"
                      variant="outline"
                      onClick={() =>
                        setDraftLines((current) =>
                          current.filter((_, rowIndex) => rowIndex !== index)
                        )
                      }
                      disabled={draftLines.length === 1}
                    >
                      Remove
                    </Button>
                  </div>
                ))}
                <div className="flex flex-wrap gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() =>
                      setDraftLines((current) => [
                        ...current,
                        { variant_id: "", device_id: "", quantity: "" },
                      ])
                    }
                  >
                    Add line
                  </Button>
                  <StepContinue>Continue to review</StepContinue>
                </div>
              </StepPanel>
              <StepPanel step={2}>
                <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-3 text-sm">
                  <dt className="text-muted-foreground">From</dt>
                  <dd>{sourceId ? locationName(sourceId) : "Not chosen"}</dd>
                  <dt className="text-muted-foreground">To</dt>
                  <dd>{destId ? locationName(destId) : "Not chosen"}</dd>
                  <dt className="text-muted-foreground">Note</dt>
                  <dd className="break-words">{note.trim() || "No note"}</dd>
                </dl>
                <ul className="divide-y border-y">
                  {draftLines
                    .filter(
                      (line) =>
                        line.variant_id.trim() !== "" ||
                        line.device_id.trim() !== "" ||
                        line.quantity.trim() !== ""
                    )
                    .map((line, index) => (
                      <li key={index} className="py-3 text-sm">
                        <div className="flex justify-between gap-3">
                          <strong>
                            {variants.data?.find(
                              (item) => item.id === line.variant_id
                            )?.name ?? "Unnamed item"}
                          </strong>
                          <span className="tabular-nums">
                            {line.quantity.trim() || "—"}
                          </span>
                        </div>
                        {line.device_id ? (
                          <p className="mt-1 text-xs text-muted-foreground">
                            {devices.data
                              ?.find((device) => device.id === line.device_id)
                              ?.identifiers.map(
                                (identifier) => identifier.value
                              )
                              .join(" · ") ?? "Selected device"}
                          </p>
                        ) : null}
                      </li>
                    ))}
                </ul>
                <p className="text-sm text-muted-foreground">
                  Saving the draft moves no stock. The saved draft then opens on
                  the Transfers page, where you send it.
                </p>
              </StepPanel>
            </StepFlow>
          </div>
        </FormSheet>
      )}

      <QueryGate
        isPending={list.isPending}
        error={list.error}
        onRetry={() => list.refetch()}
        isRetrying={list.isFetching}
        errorTitle="Could not load transfers"
      >
        {(list.data ?? []).length === 0 ? (
          <Empty kind="nothing-yet" className="min-h-48">
            <EmptyHeader>
              <EmptyTitle>No transfers yet</EmptyTitle>
              <EmptyDescription>
                Draft a transfer between two active locations.
              </EmptyDescription>
            </EmptyHeader>
          </Empty>
        ) : (
          <div className="min-w-0 overflow-x-auto">
            <RecordsTable
              rows={list.data ?? []}
              caption="Transfers"
              emptyTitle="No transfers yet"
              emptyDescription="Draft a transfer between two active locations."
              columns={[
                {
                  id: "route",
                  header: "From → To",
                  wrap: true,
                  cell: (row) => (
                    <div>
                      <p className="font-medium">
                        {locationName(row.source_location_id)} →{" "}
                        {locationName(row.dest_location_id)}
                      </p>
                      <p className="text-xs text-muted-foreground">
                        {row.note || "No note"}
                      </p>
                    </div>
                  ),
                },
                {
                  id: "status",
                  header: "Status",
                  cell: (row) => (
                    <Badge variant="outline">
                      {transferStatusLabel(row.status)}
                    </Badge>
                  ),
                },
                {
                  id: "open",
                  header: "Open",
                  width: "compact",
                  cell: (row) => (
                    <Button
                      type="button"
                      variant={selectedId === row.id ? "default" : "outline"}
                      disabled={postingLocked}
                      onClick={() => {
                        setSelectedId(row.id)
                        setLegQty({})
                        setActionError(null)
                      }}
                    >
                      {selectedId === row.id ? "Selected" : "Open"}
                    </Button>
                  ),
                },
              ]}
            />
          </div>
        )}
      </QueryGate>

      {selectedId ? (
        <QueryGate
          isPending={detail.isPending}
          error={detail.error}
          onRetry={() => detail.refetch()}
          isRetrying={detail.isFetching}
          errorTitle="Could not load transfer"
        >
          {transfer ? (
            <section className="grid min-w-0 gap-4">
              <div className="flex flex-wrap items-center gap-2">
                <SectionTitle size="sm">
                  {locationName(transfer.source_location_id)} →{" "}
                  {locationName(transfer.dest_location_id)}
                </SectionTitle>
                <Badge variant="outline">
                  {transferStatusLabel(transfer.status)}
                </Badge>
              </div>
              <div className="min-w-0 overflow-x-auto">
                <RecordsTable
                  rows={transfer.lines}
                  caption="Transfer lines"
                  emptyTitle="No lines"
                  emptyDescription="This transfer has no lines."
                  columns={[
                    {
                      id: "line",
                      header: "Line",
                      wrap: true,
                      cell: (row) => (
                        <div>
                          <p className="text-xs text-muted-foreground">
                            {variants.data?.find(
                              (variant) => variant.id === row.variant_id
                            )?.name ?? "Unknown item"}
                            {row.device_id
                              ? ` · ${
                                  devices.data
                                    ?.find(
                                      (device) => device.id === row.device_id
                                    )
                                    ?.identifiers.map(
                                      (identifier) => identifier.value
                                    )
                                    .join(" · ") || "Device"
                                }`
                              : ""}
                          </p>
                          <p>
                            Asked for {row.requested_quantity} · Sent{" "}
                            {row.dispatched_quantity} · Received{" "}
                            {row.received_quantity} · Sent back{" "}
                            {row.returned_quantity} · Lost {row.lost_quantity}
                          </p>
                        </div>
                      ),
                    },
                    {
                      id: "action",
                      header:
                        transfer.status === "draft"
                          ? "Quantity to send"
                          : "Quantity",
                      width: "compact",
                      cell: (row) =>
                        settled ? (
                          <span className="text-xs text-muted-foreground">
                            Done
                          </span>
                        ) : transfer.status === "draft" ? (
                          <bdi dir="ltr">{row.requested_quantity}</bdi>
                        ) : (
                          <Input
                            disabled={postingLocked}
                            aria-label={`Quantity to move for ${itemName(row.variant_id)}`}
                            placeholder={remaining(row)}
                            inputMode="decimal"
                            value={legQty[row.id] ?? ""}
                            onChange={(event) =>
                              setLegQty((current) => ({
                                ...current,
                                [row.id]: event.target.value,
                              }))
                            }
                          />
                        ),
                    },
                  ]}
                />
              </div>
              {!settled ? (
                <div className="grid gap-3">
                  {canManage && transfer.status === "draft" ? (
                    <p className="text-xs text-muted-foreground">
                      Sending takes every item, in full, out of the From
                      location. It stays on its way until it is received.
                    </p>
                  ) : null}
                  {canManage ? (
                    <div className="flex flex-wrap gap-2">
                      {transfer.status === "draft" ? (
                        <>
                          <Button
                            type="button"
                            onClick={() => dispatch.mutate(transfer)}
                            disabled={dispatch.isPending || postingLocked}
                          >
                            {dispatch.isPending ? "Sending" : "Send transfer"}
                          </Button>
                          <Button
                            type="button"
                            variant="outline"
                            onClick={() => cancel.mutate(transfer)}
                            disabled={cancel.isPending || postingLocked}
                          >
                            Discard draft
                          </Button>
                        </>
                      ) : (
                        <>
                          <Button
                            type="button"
                            onClick={() => submitMovement("receive", transfer)}
                            disabled={postingLocked}
                          >
                            Receive
                          </Button>
                          <Button
                            type="button"
                            variant="outline"
                            onClick={() => submitMovement("return", transfer)}
                            disabled={postingLocked}
                          >
                            Send the rest back
                          </Button>
                        </>
                      )}
                    </div>
                  ) : null}
                  {user?.role === "owner" && transfer.status !== "draft" ? (
                    <RecordPanel
                      aria-label="Lost in transit"
                      render={<section />}
                      padding="sm"
                      spacing="compact"
                      className="grid"
                    >
                      <h3 className="text-sm font-medium">
                        Write off stock lost in transit (owner only)
                      </h3>
                      <fieldset
                        disabled={postingLocked}
                        className="grid gap-3 sm:grid-cols-3"
                      >
                        <PeriodField
                          id="transfer-loss-period"
                          value={lossPeriod}
                          onChange={setLossPeriod}
                        />
                        <Field>
                          <FieldLabel htmlFor="transfer-loss-reason">
                            Reason
                          </FieldLabel>
                          <AppSelect
                            id="transfer-loss-reason"
                            value={lossReason}
                            onChange={setLossReason}
                            placeholder="Select reason"
                            options={LOSS_REASONS}
                          />
                        </Field>
                        <Field>
                          <FieldLabel htmlFor="transfer-loss-note">
                            Note{lossReason === "other" ? " (required)" : ""}
                          </FieldLabel>
                          <Input
                            id="transfer-loss-note"
                            value={lossNote}
                            onChange={(event) =>
                              setLossNote(event.target.value)
                            }
                            maxLength={500}
                          />
                        </Field>
                      </fieldset>
                      <div>
                        <Button
                          type="button"
                          variant="destructive"
                          onClick={() => submitMovement("loss", transfer)}
                          disabled={postingLocked}
                        >
                          {movement.isPending
                            ? "Saving"
                            : "Write off lost stock"}
                        </Button>
                      </div>
                    </RecordPanel>
                  ) : null}
                </div>
              ) : (
                <p className="text-xs text-muted-foreground">
                  {transfer.status === "cancelled"
                    ? "Draft discarded. No stock was moved."
                    : "Received transfers cannot change. To move stock back, create a new transfer from the other location."}
                </p>
              )}
            </section>
          ) : null}
        </QueryGate>
      ) : null}
    </div>
  )
}
