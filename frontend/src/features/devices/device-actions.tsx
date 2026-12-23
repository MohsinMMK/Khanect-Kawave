import { useState } from "react"
import { SmartPhone01Icon } from "@hugeicons/core-free-icons"
import { useQuery } from "@tanstack/react-query"
import { toast } from "@/lib/toast"

import { AppSelect } from "@/components/app-select"
import { DeviceIdentifierInput } from "@/components/device-identifier-input"
import { errorMessage } from "@/components/form-utils"
import { MoneyText } from "@/components/money-text"
import { PeriodField } from "@/components/period-field"
import { RecordAddFooter, RecordAddSheet } from "@/components/record-add-sheet"
import {
  RecordFieldRow,
  RecordFieldSection,
  RecordSections,
} from "@/components/record-profile"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import {
  Field,
  FieldDescription,
  FieldGroup,
  FieldLabel,
} from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import {
  correctIdentifier,
  fetchOpenPeriods,
  releaseDeviceHold,
  writeOffDevice,
} from "@/lib/api"
import { useIdempotencyKey } from "@/lib/idempotency"
import { keys } from "@/lib/query-keys"
import { deviceIdentityLabel, formatIdentifier } from "@/lib/staff-labels"
import type { DeviceView, IdentifierView } from "@/lib/types"
import { useBusinessMutation as useMutation } from "@/lib/use-business-mutation"
import { useBusinessToday } from "@/lib/use-business-today"
import { useDefaultPeriod } from "@/lib/use-default-period"

export function CorrectIdentifierSheet({
  device,
  open,
  onOpenChange,
  onSaved,
}: {
  device: DeviceView
  open: boolean
  onOpenChange: (open: boolean) => void
  onSaved: () => Promise<void>
}) {
  const first = device.identifiers[0]
  const [identifierId, setIdentifierId] = useState(first?.id ?? "")
  const [newValue, setNewValue] = useState(first?.value ?? "")
  const [scope, setScope] = useState(first?.manufacturer_scope ?? "")
  const [reason, setReason] = useState("")
  const [submitted, setSubmitted] = useState(false)
  const [wasOpen, setWasOpen] = useState(open)
  const chosen = device.identifiers.find((item) => item.id === identifierId)
  function choose(identifier: IdentifierView | undefined) {
    setIdentifierId(identifier?.id ?? "")
    setNewValue(identifier?.value ?? "")
    setScope(identifier?.manufacturer_scope ?? "")
  }
  // Start from the current value each time the sheet opens.
  if (open !== wasOpen) {
    setWasOpen(open)
    if (open) {
      choose(first)
      setReason("")
      // A refusal from an earlier opening is not shown again.
      setSubmitted(false)
    }
  }
  const correct = useMutation({
    mutationFn: () =>
      correctIdentifier(device.id, {
        identifier_id: identifierId,
        new_value: newValue,
        manufacturer_scope: scope || null,
        reason,
      }),
    onSuccess: async () => {
      toast.success("IMEI or serial number corrected")
      await onSaved()
    },
  })
  const dirty =
    newValue !== (chosen?.value ?? "") ||
    scope !== (chosen?.manufacturer_scope ?? "") ||
    reason !== ""
  // The sheet starts on the current value, so saving it unchanged would
  // record a correction that changes nothing.
  const unchanged =
    newValue.trim() === (chosen?.value ?? "") &&
    scope.trim() === (chosen?.manufacturer_scope ?? "")
  // Two scans joined in one field would otherwise be saved as the IMEI.
  const imeiInvalid =
    chosen?.identifier_type === "imei" && !/^\d{8,16}$/.test(newValue.trim())
  function save() {
    setSubmitted(true)
    if (unchanged || imeiInvalid) return
    correct.mutate()
  }

  return (
    <RecordAddSheet
      open={open}
      onOpenChange={(next) => {
        onOpenChange(next)
        // A closed sheet drops the last refusal, so reopening starts clean.
        if (!next && !correct.isPending) correct.reset()
      }}
      title="Correct IMEI or serial number"
      description="Fix a typing mistake"
      icon={SmartPhone01Icon}
      dirty={dirty}
      pending={correct.isPending}
      footer={
        <RecordAddFooter>
          <Button type="button" disabled={correct.isPending} onClick={save}>
            Save correction
          </Button>
        </RecordAddFooter>
      }
    >
      <RecordSections>
        <RecordFieldSection title="Correction">
          <RecordFieldRow label="Number" htmlFor="ident-id">
            <AppSelect
              id="ident-id"
              value={identifierId}
              onChange={(id) =>
                choose(device.identifiers.find((item) => item.id === id))
              }
              placeholder="Select IMEI or serial number"
              options={device.identifiers.map((item) => ({
                value: item.id,
                label: formatIdentifier(item),
              }))}
            />
          </RecordFieldRow>
          <RecordFieldRow label="New value" htmlFor="ident-new">
            <DeviceIdentifierInput
              id="ident-new"
              label="new value"
              kind={chosen?.identifier_type === "imei" ? "imei" : "serial"}
              value={newValue}
              onChange={setNewValue}
            />
          </RecordFieldRow>
          <RecordFieldRow label="Brand" htmlFor="ident-scope">
            <Input
              id="ident-scope"
              value={scope}
              onChange={(event) => setScope(event.target.value)}
            />
            <FieldDescription>Only for serial numbers.</FieldDescription>
          </RecordFieldRow>
          <RecordFieldRow label="Reason" htmlFor="ident-reason">
            <Input
              id="ident-reason"
              value={reason}
              onChange={(event) => setReason(event.target.value)}
              maxLength={500}
            />
          </RecordFieldRow>
        </RecordFieldSection>
        {submitted && unchanged ? (
          <p role="alert" className="text-sm text-destructive">
            Nothing to change. Type the correct IMEI or serial number first.
          </p>
        ) : submitted && imeiInvalid ? (
          <p role="alert" className="text-sm text-destructive">
            IMEI must contain 8 to 16 digits. Check the scanned or pasted
            number.
          </p>
        ) : submitted && correct.error ? (
          <p role="alert" className="text-sm text-destructive">
            {errorMessage(correct.error)}
          </p>
        ) : null}
      </RecordSections>
    </RecordAddSheet>
  )
}

export function ReleaseHoldDialog({
  device,
  open,
  onOpenChange,
  onSaved,
}: {
  device: DeviceView
  open: boolean
  onOpenChange: (open: boolean) => void
  onSaved: () => Promise<void>
}) {
  const release = useMutation({
    mutationFn: () => releaseDeviceHold(device.id),
    onSuccess: async () => {
      toast.success("Device released for sale")
      await onSaved()
    },
  })
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Release for sale</DialogTitle>
          <DialogDescription>
            {deviceIdentityLabel(device)} becomes available for sale. This is
            not a write-off.
          </DialogDescription>
        </DialogHeader>
        {release.error ? (
          <p role="alert" className="text-sm text-destructive">
            {errorMessage(release.error)}
          </p>
        ) : null}
        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            onClick={() => onOpenChange(false)}
          >
            Keep waiting
          </Button>
          <Button
            type="button"
            disabled={release.isPending}
            onClick={() => release.mutate()}
          >
            Release for sale
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

export function WriteOffDialog({
  device,
  open,
  onOpenChange,
  onSaved,
}: {
  device: DeviceView
  open: boolean
  onOpenChange: (open: boolean) => void
  onSaved: () => Promise<void>
}) {
  const [periodId, setPeriodId] = useState("")
  const [memo, setMemo] = useState("")
  const writeOffKey = useIdempotencyKey("wo")
  // The write-off posts at the shop's business date: preselect the one open
  // period that holds it (the field below reads the same cached list).
  const periods = useQuery({
    queryKey: keys.openPeriods,
    queryFn: fetchOpenPeriods,
    enabled: open,
  })
  const today = useBusinessToday({ enabled: open })
  const writeOff = useMutation({
    mutationFn: () =>
      writeOffDevice(device.id, {
        idempotency_key: writeOffKey.key,
        period_id: periodId,
        memo: memo.trim() || undefined,
      }),
    onSuccess: async (document) => {
      toast.success(`Write-off ${document.doc_number}`)
      writeOffKey.rotate()
      await onSaved()
    },
  })
  const { markTouched: markPeriodTouched } = useDefaultPeriod({
    periods: periods.data,
    effectiveDate: today,
    value: periodId,
    onChange: setPeriodId,
    locked: writeOff.isPending || !open,
  })
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (writeOff.isPending) {
          return
        }
        onOpenChange(next)
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Write off device</DialogTitle>
          <DialogDescription>
            Writes off {deviceIdentityLabel(device)} as a shop expense. This is
            not a customer return. The current cost is shown before you save.
          </DialogDescription>
        </DialogHeader>
        <FieldGroup>
          <p className="text-sm">
            Current cost{" "}
            {device.current_cost ? (
              <MoneyText value={device.current_cost} />
            ) : (
              "—"
            )}
            .
          </p>
          <PeriodField
            id="wo-period"
            value={periodId}
            onChange={(value) => {
              markPeriodTouched()
              setPeriodId(value)
            }}
          />
          <Field>
            <FieldLabel htmlFor="wo-memo">Note (optional)</FieldLabel>
            <Textarea
              id="wo-memo"
              value={memo}
              onChange={(event) => setMemo(event.target.value)}
              maxLength={500}
              placeholder="Why it is written off"
            />
          </Field>
          <FieldDescription>
            If it fails, try again — it won't be saved twice.
          </FieldDescription>
          {writeOff.error ? (
            <p role="alert" className="text-sm text-destructive">
              {errorMessage(writeOff.error)}
            </p>
          ) : null}
        </FieldGroup>
        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            disabled={writeOff.isPending}
            onClick={() => onOpenChange(false)}
          >
            Keep device
          </Button>
          <Button
            type="button"
            variant="destructive"
            disabled={writeOff.isPending || !periodId}
            onClick={() => writeOff.mutate()}
          >
            Write off
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
