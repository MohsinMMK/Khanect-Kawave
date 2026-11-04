import { useState } from "react"
import { useBusinessMutation as useMutation } from "@/lib/use-business-mutation"

import { errorMessage } from "@/components/form-utils"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { archiveParty } from "@/lib/api"
import type { Party } from "@/lib/types"

export function PartyArchiveDialog({
  party,
  open,
  onOpenChange,
  onArchived,
  returnFocusId,
}: {
  party: Party
  open: boolean
  onOpenChange: (open: boolean) => void
  onArchived: () => Promise<void>
  /** The field that opened the steps, which keeps the focus after them. */
  returnFocusId?: string
}) {
  const [step, setStep] = useState(0)
  const [reason, setReason] = useState("")
  const [enteredName, setEnteredName] = useState("")
  const archive = useMutation({
    mutationFn: () => archiveParty(party.id, party.display_name, reason.trim()),
    onSuccess: async () => {
      onOpenChange(false)
      await onArchived()
    },
  })

  const close = (nextOpen: boolean) => {
    if (archive.isPending) return
    onOpenChange(nextOpen)
    if (!nextOpen) {
      setStep(0)
      setReason("")
      setEnteredName("")
      archive.reset()
    }
  }

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent
        finalFocus={() =>
          (returnFocusId && document.getElementById(returnFocusId)) || true
        }
      >
        <DialogHeader>
          <DialogTitle>Archive {party.display_name}</DialogTitle>
          <DialogDescription>
            Step {step + 1} of 3 · This record and its transaction history will
            remain available in Inactive.
          </DialogDescription>
        </DialogHeader>
        {step === 0 ? (
          <div className="flex flex-col gap-3 text-sm">
            <p>
              Archiving removes this person from active customer and supplier
              choices. Existing invoices, purchases, balances and audit records
              stay linked to the same profile.
            </p>
            <p className="text-foreground/70">
              Review open transactions before archiving. An owner can restore
              this record later.
            </p>
          </div>
        ) : null}
        {step === 1 ? (
          <Field>
            <FieldLabel htmlFor="archive-party-reason">
              Reason for archiving
            </FieldLabel>
            <Textarea
              id="archive-party-reason"
              value={reason}
              maxLength={500}
              onChange={(event) => setReason(event.target.value)}
            />
            <FieldDescription>
              Enter at least 10 characters. This reason is audited.
            </FieldDescription>
          </Field>
        ) : null}
        {step === 2 ? (
          <Field>
            <FieldLabel htmlFor="archive-party-name">
              Type <bdi>{party.display_name}</bdi> to confirm
            </FieldLabel>
            <Input
              id="archive-party-name"
              value={enteredName}
              autoComplete="off"
              onChange={(event) => setEnteredName(event.target.value)}
            />
            <FieldDescription>
              No customer or supplier record is permanently deleted.
            </FieldDescription>
          </Field>
        ) : null}
        {archive.error ? (
          <p role="alert" className="text-sm text-destructive">
            {errorMessage(archive.error)}
          </p>
        ) : null}
        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => close(false)}>
            Cancel
          </Button>
          {step > 0 ? (
            <Button
              type="button"
              variant="outline"
              onClick={() => setStep(step - 1)}
            >
              Back
            </Button>
          ) : null}
          {step < 2 ? (
            <Button
              type="button"
              disabled={step === 1 && reason.trim().length < 10}
              onClick={() => setStep(step + 1)}
            >
              Continue
            </Button>
          ) : (
            <Button
              type="button"
              variant="destructive"
              disabled={enteredName !== party.display_name || archive.isPending}
              onClick={() => archive.mutate()}
            >
              Archive record
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
