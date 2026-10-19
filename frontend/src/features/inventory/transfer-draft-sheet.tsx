import { useId, useState } from "react"
import { HugeiconsIcon } from "@hugeicons/react"
import {
  Add01Icon,
  DeliveryReturn01Icon,
  Location01Icon,
  Note01Icon,
} from "@hugeicons/core-free-icons"
import { useQuery } from "@tanstack/react-query"

import { AppSelect } from "@/components/app-select"
import { FormSheet } from "@/components/form-sheet"
import { IconTile } from "@/components/icon-tile"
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
import { fetchDevices, fetchVariants } from "@/lib/api"
import { locationLabel } from "@/lib/location-label"
import { keys } from "@/lib/query-keys"
import { businessQueryKey } from "@/lib/session-runtime"
import type { InventoryLocation } from "@/lib/types"
import { TransferDraftLinesTable } from "./transfer-draft-lines"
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
  const devices = useQuery({
    queryKey: businessQueryKey(["devices", "transfer-choices"]),
    queryFn: () => fetchDevices(),
    enabled: open,
  })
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
    <FormSheet
      open={open}
      onOpenChange={onOpenChange}
      onCloseComplete={reset}
      title="New transfer"
      headerLayout="record"
      titleLeading={
        <IconTile size="sm" className="size-8">
          <HugeiconsIcon
            icon={DeliveryReturn01Icon}
            aria-hidden="true"
            className="size-5"
          />
        </IconTile>
      }
      size="profile"
      contentSizing="fill"
      mobileDrawerSize="tall"
      mobileClosePlacement="header"
      footerDensity="band"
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
        <div className="flex w-full min-w-0 items-center justify-between gap-3">
          <span className="min-w-0 truncate text-sm text-muted-foreground">
            Saving moves no stock.
          </span>
          <Button type="submit" disabled={saving || blocked}>
            {saving ? "Saving…" : uncertain ? "Try again" : "Save transfer"}
          </Button>
        </div>
      }
    >
      <RecordSections>
        {error ? (
          <Alert variant="destructive">
            <AlertTitle>Transfer not saved</AlertTitle>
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
              icon={Location01Icon}
              label="From location"
              htmlFor={ids.source}
              labelWidth="wide"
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
              icon={Location01Icon}
              label="To location"
              htmlFor={ids.dest}
              labelWidth="wide"
              invalid={Boolean(problems.destId)}
            >
              <AppSelect
                id={ids.dest}
                value={destId}
                onChange={setDestId}
                placeholder="Choose location"
                options={locationOptions}
                {...errorProps(ids.dest, problems.destId)}
              />
              {fieldError(ids.dest, problems.destId)}
            </RecordFieldRow>
          </RecordFieldSection>
          <RecordFieldSection title="Items">
            <div className="flex min-w-0 flex-col gap-3">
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
              <TransferDraftLinesTable
                lines={lines}
                variants={variants.data ?? []}
                devices={devices.data ?? []}
                sourceId={sourceId}
                itemsDisabled={variants.isPending || variants.isError}
                devicesDisabled={devices.isPending || devices.isError}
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
            <RecordFieldRow
              icon={Note01Icon}
              label="Note"
              htmlFor={ids.note}
              labelWidth="wide"
            >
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
    </FormSheet>
  )
}
