import { useId, useState } from "react"
import { HugeiconsIcon } from "@hugeicons/react"
import { Add01Icon, DeliveryReturn01Icon } from "@hugeicons/core-free-icons"
import { useQueries, useQuery } from "@tanstack/react-query"

import { AppSelect } from "@/components/app-select"
import { RecordAddFooter, RecordAddSheet } from "@/components/record-add-sheet"
import { ErrorAlert } from "@/components/query-state"
import {
  RecordFieldRow,
  RecordFieldSection,
  RecordSections,
} from "@/components/record-profile"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { FieldError } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { fetchAllDevices, fetchVariants } from "@/lib/api"
import { locationLabel } from "@/lib/location-label"
import { keys } from "@/lib/query-keys"
import type { InventoryLocation } from "@/lib/types"
import {
  TransferDraftLinesTable,
  type TransferDeviceChoices,
} from "./transfer-draft-lines"
import {
  buildTransferCommand,
  emptyTransferLine,
  hasTransferDraftProblems,
  isTouchedTransferLine,
  transferDraftProblems,
  type CreateTransferCommand,
  type TransferDraftLine,
} from "./transfer-draft-model"
import { keepEnterFromPosting } from "@/lib/keep-enter-from-posting"

/**
 * New transfer as one record sheet: From and To locations, the lines, a
 * note, then one Save transfer. Saving keeps a draft and moves no stock;
 * the saved transfer opens on the page, where it is sent. The page owns the
 * save so an unconfirmed one is retried with the identical request.
 */
export function TransferDraftSheet({
  open,
  onOpenChange,
  locations,
  saving,
  uncertain,
  blocked,
  error,
  onSave,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** Real locations a transfer may use (never the in-transit one). */
  locations: readonly InventoryLocation[]
  saving: boolean
  /** The last save's outcome is unknown; Save retries the same request. */
  uncertain: boolean
  /** Another transfer movement is unconfirmed, so nothing new is saved. */
  blocked: boolean
  error: string | null
  /** Receives a builder; the page reuses its retained request instead. */
  onSave: (build: () => CreateTransferCommand) => void
}) {
  const ids = { source: useId(), dest: useId(), note: useId() }
  const [sourceId, setSourceId] = useState("")
  const [destId, setDestId] = useState("")
  const [note, setNote] = useState("")
  const [lines, setLines] = useState<TransferDraftLine[]>(() => [
    emptyTransferLine(),
  ])
  const [submitted, setSubmitted] = useState(false)
  const variants = useQuery({
    queryKey: keys.variants,
    queryFn: () => fetchVariants(),
    enabled: open,
  })
  // Each serialized item's devices at the From location, filtered by the
  // server and read page by page, so the old 200-device list cap no longer
  // hides any; a list that still stops at its limit says so on the line.
  const deviceVariantIds = sourceId
    ? [
        ...new Set(
          lines
            .filter(
              (line) =>
                variants.data?.find((variant) => variant.id === line.variant_id)
                  ?.tracking_mode === "serialized"
            )
            .map((line) => line.variant_id)
        ),
      ]
    : []
  const deviceQueries = useQueries({
    queries: deviceVariantIds.map((variantId) => ({
      queryKey: keys.devices(`transfer:${sourceId}:${variantId}`),
      queryFn: ({ signal }: { signal: AbortSignal }) =>
        fetchAllDevices(
          { variant_id: variantId, location_id: sourceId },
          { signal }
        ),
      enabled: open,
    })),
  })
  const deviceChoices: TransferDeviceChoices = new Map(
    deviceVariantIds.flatMap((variantId, index) => {
      const data = deviceQueries[index]?.data
      return data ? [[variantId, data] as const] : []
    })
  )
  const devicesError = deviceQueries.find((query) => query.isError)?.error
  const draft = { sourceId, destId, note, lines }
  const problems = submitted
    ? transferDraftProblems(draft)
    : { byLine: new Map<string, string>() }
  const pending = saving || uncertain
  const dirty = Boolean(
    sourceId || destId || note.trim() || lines.some(isTouchedTransferLine)
  )
  const locationOptions = locations.map((location) => ({
    value: location.id,
    label: locationLabel(location),
  }))

  function reset() {
    setSourceId("")
    setDestId("")
    setNote("")
    setLines([emptyTransferLine()])
    setSubmitted(false)
  }
  const changeLine = (localId: string, patch: Partial<TransferDraftLine>) =>
    setLines((current) =>
      current.map((line) =>
        line.local_id === localId ? { ...line, ...patch } : line
      )
    )
  const fieldError = (id: string, problem: string | undefined) =>
    problem ? <FieldError id={`${id}-error`}>{problem}</FieldError> : null
  const errorProps = (id: string, problem: string | undefined) =>
    problem
      ? { "aria-invalid": true as const, "aria-describedby": `${id}-error` }
      : {}

  return (
    <RecordAddSheet
      icon={DeliveryReturn01Icon}
      open={open}
      onOpenChange={onOpenChange}
      onCloseComplete={reset}
      title="New transfer"
      dirty={dirty}
      // An unconfirmed save holds the sheet open for the identical retry.
      pending={pending}
      form={{
        noValidate: true,
        onSubmit: (event) => {
          event.preventDefault()
          if (saving || blocked) return
          // A retained request is retried as it was sent.
          if (uncertain) {
            onSave(() => buildTransferCommand(draft))
            return
          }
          setSubmitted(true)
          if (hasTransferDraftProblems(transferDraftProblems(draft))) return
          onSave(() => buildTransferCommand(draft))
        },
      }}
      footer={
        <RecordAddFooter summary="Saving moves no stock.">
          <Button type="submit" disabled={saving || blocked}>
            {saving ? "Saving…" : uncertain ? "Try again" : "Save transfer"}
          </Button>
        </RecordAddFooter>
      }
    >
      <RecordSections>
        {error ? (
          <Alert variant="destructive">
            <AlertTitle>Not saved</AlertTitle>
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        ) : null}
        {uncertain ? (
          <Alert variant="warning">
            <AlertTitle>We couldn't confirm the transfer was saved</AlertTitle>
            <AlertDescription>
              Try again before leaving — it won't be saved twice.
            </AlertDescription>
          </Alert>
        ) : null}
        <fieldset
          disabled={pending}
          className="contents"
          onKeyDown={keepEnterFromPosting}
        >
          <RecordFieldSection title="Route">
            <RecordFieldRow
              label="From location"
              htmlFor={ids.source}
              invalid={Boolean(problems.sourceId)}
            >
              <AppSelect
                id={ids.source}
                value={sourceId}
                onChange={(value) => {
                  setSourceId(value)
                  // Devices are picked at the From location.
                  setLines((current) =>
                    current.map((line) => ({ ...line, device_id: "" }))
                  )
                }}
                placeholder="Choose location"
                options={locationOptions}
                {...errorProps(ids.source, problems.sourceId)}
              />
              {fieldError(ids.source, problems.sourceId)}
            </RecordFieldRow>
            <RecordFieldRow
              label="To location"
              htmlFor={ids.dest}
              invalid={Boolean(problems.destId)}
            >
              <AppSelect
                id={ids.dest}
                value={destId}
                onChange={setDestId}
                placeholder="Choose location"
                // Stock cannot move to where it already is; a To already
                // chosen stays listed so its problem can be shown.
                options={locationOptions.filter(
                  (option) =>
                    option.value !== sourceId || option.value === destId
                )}
                {...errorProps(ids.dest, problems.destId)}
              />
              {fieldError(ids.dest, problems.destId)}
            </RecordFieldRow>
          </RecordFieldSection>
          <RecordFieldSection title="Items">
            <div className="flex min-w-0 flex-col gap-3">
              {variants.isError || devicesError ? (
                <ErrorAlert
                  title="Transfer items unavailable"
                  error={variants.error ?? devicesError}
                  onRetry={() => {
                    void variants.refetch()
                    for (const query of deviceQueries)
                      if (query.isError) void query.refetch()
                  }}
                />
              ) : null}
              <TransferDraftLinesTable
                lines={lines}
                variants={variants.data ?? []}
                deviceChoices={deviceChoices}
                sourceId={sourceId}
                itemsDisabled={variants.isPending || variants.isError}
                problems={problems.byLine}
                onChange={changeLine}
                onRemove={(localId) =>
                  setLines((current) =>
                    current.filter((line) => line.local_id !== localId)
                  )
                }
              />
              {problems.lines ? (
                <FieldError>{problems.lines}</FieldError>
              ) : null}
              <div>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() =>
                    setLines((current) => [...current, emptyTransferLine()])
                  }
                >
                  <HugeiconsIcon
                    icon={Add01Icon}
                    data-icon="inline-start"
                    aria-hidden="true"
                  />
                  Add line
                </Button>
              </div>
            </div>
          </RecordFieldSection>
          <RecordFieldSection title="Notes">
            <RecordFieldRow label="Note" htmlFor={ids.note}>
              <Input
                id={ids.note}
                value={note}
                maxLength={500}
                autoComplete="off"
                placeholder="Optional"
                onChange={(event) => setNote(event.target.value)}
              />
            </RecordFieldRow>
          </RecordFieldSection>
        </fieldset>
      </RecordSections>
    </RecordAddSheet>
  )
}
