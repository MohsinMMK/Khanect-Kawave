import { useId, useRef, useState, type FormEvent, type ReactNode } from "react"
import { useQueryClient } from "@tanstack/react-query"
import { HugeiconsIcon } from "@hugeicons/react"
import { PencilEdit02Icon } from "@hugeicons/core-free-icons"
import { toast } from "sonner"

import { AccountPasswordInput } from "@/components/account-fields"
import { ErrorAlert } from "@/components/query-state"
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
  FieldError,
  FieldGroup,
  FieldLabel,
} from "@/components/ui/field"
import { Spinner } from "@/components/ui/spinner"
import { Textarea } from "@/components/ui/textarea"
import { GoogleStepUpNote } from "@/features/settings/google-step-up-note"
import {
  stepUpFailure,
  stepUpProof,
  useConfirmsWithGoogle,
} from "@/features/settings/step-up"
import { correctInvoice } from "@/lib/api"
import { ApiRequestError } from "@/lib/http"
import { newIdempotencyKey } from "@/lib/idempotency"
import { useT } from "@/lib/i18n/i18n"
import { keys, refreshAfterPosting } from "@/lib/query-keys"
import type { DocumentView } from "@/lib/types"
import {
  CORRECTION_REASON_MAX_LENGTH,
  type CorrectionDraft,
} from "./invoice-correction-model"

/** A read value the owner clicks to turn into its field. */
export function EditableValue({
  label,
  onEdit,
  children,
}: {
  label: string
  onEdit: () => void
  children: ReactNode
}) {
  return (
    <Button
      type="button"
      variant="inline-edit-start"
      size="inline-edit-start"
      aria-label={label}
      onClick={onEdit}
    >
      <span className="min-w-0">{children}</span>
      <HugeiconsIcon
        icon={PencilEdit02Icon}
        aria-hidden="true"
        data-icon="inline-end"
        className="text-muted-foreground"
      />
    </Button>
  )
}

function correctionFailure(error: unknown): unknown {
  if (error instanceof ApiRequestError && error.code === "version_conflict")
    return new Error(
      "This invoice changed while you were editing. Cancel to see the latest copy, then edit again."
    )
  return error
}

/**
 * Confirms an owner edit: a reason kept with the change, and the current
 * password (or a Google confirmation) because the sealed invoice changes.
 */
export function ConfirmCorrectionDialog({
  document,
  draft,
  open,
  onOpenChange,
  onSaved,
}: {
  document: DocumentView
  draft: CorrectionDraft
  open: boolean
  onOpenChange: (open: boolean) => void
  /** Called after the server sealed the new copy. */
  onSaved: () => void
}) {
  const t = useT()
  const withGoogle = useConfirmsWithGoogle()
  const id = useId().replace(/[^\w-]/g, "")
  const queryClient = useQueryClient()
  const [reason, setReason] = useState("")
  const [password, setPassword] = useState("")
  const [visible, setVisible] = useState(false)
  const [pending, setPending] = useState(false)
  const [reasonProblem, setReasonProblem] = useState<string | null>(null)
  const [passwordProblem, setPasswordProblem] = useState<string | null>(null)
  const [failure, setFailure] = useState<unknown>(null)
  const lock = useRef(false)
  const reasonRef = useRef<HTMLTextAreaElement>(null)
  const passwordRef = useRef<HTMLInputElement>(null)
  /** The key of the attempt being retried, kept while its facts stay the same. */
  const attempt = useRef<{ key: string; facts: string } | null>(null)

  function reset() {
    attempt.current = null
    setReason("")
    setPassword("")
    setVisible(false)
    setReasonProblem(null)
    setPasswordProblem(null)
    setFailure(null)
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (lock.current) return
    setFailure(null)
    setReasonProblem(null)
    setPasswordProblem(null)
    const trimmedReason = reason.trim()
    if (!trimmedReason) {
      setReasonProblem("Say why the invoice is changing.")
      reasonRef.current?.focus()
      return
    }
    if (!withGoogle && !password) {
      setPasswordProblem(t("settings.profile.passwordDialog.currentRequired"))
      passwordRef.current?.focus()
      return
    }
    const version = document.render_document?.snapshot_version
    if (version === undefined) return
    lock.current = true
    setPending(true)
    try {
      // Opens the Google window inside this submit when there is no password.
      const proof = await stepUpProof(withGoogle, password)
      const facts = {
        expected_snapshot_version: version,
        party_id: draft.party_id,
        invoice_date: draft.invoice_date,
        due_on: draft.due_on,
        customer_reference: draft.customer_reference.trim() || null,
        customer_notes: draft.customer_notes.trim() || null,
        reason: trimmedReason,
      }
      // A retry of the same facts reuses its key, so a lost reply never
      // records the change twice; changed facts are a new attempt.
      const factsText = JSON.stringify(facts)
      if (attempt.current?.facts !== factsText)
        attempt.current = {
          key: newIdempotencyKey("invoice-correction"),
          facts: factsText,
        }
      await correctInvoice(
        document.id,
        { ...facts, idempotency_key: attempt.current.key },
        proof
      )
      reset()
      onOpenChange(false)
      onSaved()
      toast.success(`${document.doc_number} updated. The change is recorded.`)
      const refreshed = await refreshAfterPosting(queryClient)
      if (!refreshed)
        toast.error("Saved. Reload the page to see the latest details.")
    } catch (error) {
      if (
        error instanceof ApiRequestError &&
        (error.code === "version_conflict" ||
          error.code === "idempotency_mismatch")
      )
        attempt.current = null
      if (error instanceof ApiRequestError && error.code === "version_conflict")
        void queryClient.invalidateQueries({
          queryKey: keys.document(document.id),
        })
      const shown = stepUpFailure(correctionFailure(error), withGoogle, t)
      if (error instanceof ApiRequestError && error.status === 401) {
        setPassword("")
        if (withGoogle) setFailure(shown)
        else {
          setPasswordProblem(
            shown instanceof Error
              ? shown.message
              : t("settings.profile.passwordDialog.wrongCurrent")
          )
          passwordRef.current?.focus()
        }
      } else setFailure(shown)
    } finally {
      lock.current = false
      setPending(false)
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(value) => {
        if (pending) return
        if (!value) reset()
        onOpenChange(value)
      }}
    >
      <DialogContent>
        <form
          noValidate
          onSubmit={(event) => void submit(event)}
          className="flex flex-col gap-4"
        >
          <DialogHeader>
            <DialogTitle>Save changes to {document.doc_number}?</DialogTitle>
            <DialogDescription>
              {document.render_document?.transaction_date !== draft.invoice_date
                ? "The invoice keeps its number, items and amounts, and its records move to the new date."
                : "The invoice keeps its number, date, items and amounts."}{" "}
              Links and PDFs show the new copy, and the original stays on
              record.
            </DialogDescription>
          </DialogHeader>
          <FieldGroup density="form">
            <Field data-invalid={Boolean(reasonProblem)}>
              <FieldLabel htmlFor={`${id}-reason`}>Reason</FieldLabel>
              <Textarea
                ref={reasonRef}
                id={`${id}-reason`}
                value={reason}
                maxLength={CORRECTION_REASON_MAX_LENGTH}
                disabled={pending}
                dir="auto"
                aria-invalid={Boolean(reasonProblem) || undefined}
                aria-describedby={
                  reasonProblem ? `${id}-reason-error` : `${id}-reason-hint`
                }
                onChange={(event) => {
                  setReason(event.target.value)
                  setReasonProblem(null)
                }}
              />
              {reasonProblem ? (
                <FieldError id={`${id}-reason-error`}>
                  {reasonProblem}
                </FieldError>
              ) : (
                <FieldDescription id={`${id}-reason-hint`}>
                  Kept with the change in the invoice activity.
                </FieldDescription>
              )}
            </Field>
            {withGoogle ? (
              <GoogleStepUpNote />
            ) : (
              <Field data-invalid={Boolean(passwordProblem)}>
                <FieldLabel htmlFor={`${id}-password`}>
                  {t("settings.team.change.currentPassword")}
                </FieldLabel>
                <AccountPasswordInput
                  ref={passwordRef}
                  id={`${id}-password`}
                  autoComplete="current-password"
                  required
                  maxLength={256}
                  value={password}
                  disabled={pending}
                  visible={visible}
                  onVisibilityChange={setVisible}
                  aria-invalid={Boolean(passwordProblem) || undefined}
                  aria-describedby={
                    passwordProblem ? `${id}-password-error` : undefined
                  }
                  onChange={(event) => {
                    setPassword(event.target.value)
                    setPasswordProblem(null)
                  }}
                />
                <FieldError id={`${id}-password-error`}>
                  {passwordProblem}
                </FieldError>
              </Field>
            )}
          </FieldGroup>
          {failure ? (
            <ErrorAlert error={failure} title="The invoice was not changed" />
          ) : null}
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              disabled={pending}
              onClick={() => {
                reset()
                onOpenChange(false)
              }}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              disabled={pending}
              aria-busy={pending || undefined}
            >
              {pending ? (
                <>
                  <Spinner data-icon="inline-start" aria-hidden="true" />
                  Saving…
                </>
              ) : (
                "Save changes"
              )}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
