import { useBusinessAction } from "@/lib/use-business-action"
import { RecordPanel } from "@/components/ui/record-panel"
import { Link } from "@tanstack/react-router"
import { useQueryClient } from "@tanstack/react-query"
import { useEffect, useRef, useState } from "react"
import { toast } from "sonner"

import { ErrorAlert } from "@/components/query-state"
import { Button } from "@/components/ui/button"
import {
  Field,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
} from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Spinner } from "@/components/ui/spinner"
import { Textarea } from "@/components/ui/textarea"
import { patchSettings } from "@/lib/api"
import { keys } from "@/lib/query-keys"
import type { ShopSettings } from "@/lib/types"

import { useReportSettingsDirty } from "./settings-dirty"
import { SectionHeader, SettingsPermissionNotice } from "./settings-chrome"
import { errorMessage, warrantyDaysError } from "./settings-model"

/**
 * Settings › Warranty: the shop default duration and terms edit inline in
 * their own card with a scoped Save that sends only the changed fields. No
 * sheet opens for these values. Per-device warranty policies live under
 * Warranties › Policies and link back here.
 */
export function WarrantySection({
  settings,
  canEdit,
}: {
  settings: ShopSettings
  canEdit: boolean
}) {
  const businessAction = useBusinessAction()

  // Local baselines: only our own save results replace them, so a normalized
  // server value (numeric duration) leaves the card clean right away.
  const [savedDays, setSavedDays] = useState(
    settings.warranty_duration_days?.toString() ?? ""
  )
  const [savedTerms, setSavedTerms] = useState(settings.warranty_terms_text)
  const [days, setDays] = useState(savedDays)
  const [terms, setTerms] = useState(savedTerms)
  const [pending, setPending] = useState(false)
  const [requestError, setRequestError] = useState<string | null>(null)
  const [saved, setSaved] = useState(false)
  const receiptRef = useRef<HTMLParagraphElement>(null)
  const queryClient = useQueryClient()
  const durationError = warrantyDaysError(days)
  const termsError =
    terms.length > 4000
      ? "Warranty terms must be 4,000 characters or fewer."
      : undefined
  const daysDirty = days !== savedDays
  const termsDirty = terms !== savedTerms
  const dirty = daysDirty || termsDirty
  useReportSettingsDirty("warranty", canEdit && dirty)

  // After an inline save, keep focus on the focusable success receipt.
  useEffect(() => {
    if (saved) receiptRef.current?.focus()
  }, [saved])

  function discard() {
    setDays(savedDays)
    setTerms(savedTerms)
    setRequestError(null)
    setSaved(false)
  }

  async function save() {
    if (!canEdit || pending || !dirty || durationError || termsError) return
    setPending(true)
    setRequestError(null)
    setSaved(false)
    try {
      const result = await businessAction(() =>
        patchSettings({
          ...(daysDirty
            ? {
                warranty_duration_days: days.trim()
                  ? Number(days.trim())
                  : null,
              }
            : null),
          ...(termsDirty ? { warranty_terms_text: terms } : null),
        })
      )
      const canonicalDays = result.warranty_duration_days?.toString() ?? ""
      setSavedDays(canonicalDays)
      setDays(canonicalDays)
      setSavedTerms(result.warranty_terms_text)
      setTerms(result.warranty_terms_text)
      await queryClient.invalidateQueries({ queryKey: keys.settings })
      setSaved(true)
      toast.success("Warranty terms saved")
    } catch (error) {
      setRequestError(errorMessage(error))
    } finally {
      setPending(false)
    }
  }

  return (
    <section
      className="flex min-w-0 flex-col gap-4"
      aria-labelledby="warranty-heading"
    >
      <SectionHeader
        id="warranty-heading"
        title="Warranty terms"
        description="Default warranty terms for new sales. Warranties already sold keep their original terms."
      />
      <RecordPanel
        padding="default"
        spacing="default"
        className="flex flex-col"
      >
        <FieldGroup density="comfortable">
          <Field>
            <FieldLabel htmlFor="warranty-days">
              Default duration in days
            </FieldLabel>
            <Input
              id="warranty-days"
              inputMode="numeric"
              value={days}
              disabled={!canEdit || pending}
              onChange={(event) => {
                setDays(event.target.value)
                setRequestError(null)
                setSaved(false)
              }}
              aria-invalid={Boolean(durationError)}
              autoComplete="off"
            />
            <FieldDescription>
              Leave blank for no fixed duration. Use a whole number from 0 to
              2,147,483,647.
            </FieldDescription>
            <FieldError>{durationError}</FieldError>
          </Field>
          <Field>
            <FieldLabel htmlFor="warranty-terms">Default terms</FieldLabel>
            <Textarea
              id="warranty-terms"
              value={terms}
              disabled={!canEdit || pending}
              onChange={(event) => {
                setTerms(event.target.value)
                setRequestError(null)
                setSaved(false)
              }}
              aria-invalid={Boolean(termsError)}
              className="min-h-36"
            />
            <FieldDescription>
              {terms.length.toLocaleString()} of 4,000 characters. Not legal
              guidance.
            </FieldDescription>
            <FieldError>{termsError}</FieldError>
          </Field>
        </FieldGroup>
        {requestError ? (
          <ErrorAlert
            error={new Error(requestError)}
            title="Warranty terms were not saved"
          />
        ) : null}
        {saved && !dirty ? (
          <p ref={receiptRef} role="status" tabIndex={-1} className="text-sm">
            Warranty terms saved. New sales will use these default terms.
          </p>
        ) : null}
        {canEdit ? (
          <div className="flex flex-wrap items-center gap-3">
            <Button
              type="button"
              disabled={
                pending || !dirty || Boolean(durationError || termsError)
              }
              onClick={() => void save()}
            >
              {pending ? (
                <>
                  <Spinner data-icon="inline-start" /> Saving…
                </>
              ) : (
                "Save terms"
              )}
            </Button>
            {dirty && !pending ? (
              <Button type="button" variant="ghost" onClick={discard}>
                Discard changes
              </Button>
            ) : null}
            <span className="text-sm text-muted-foreground" aria-live="polite">
              {dirty ? "Unsaved changes." : "No unsaved changes."}
            </span>
          </div>
        ) : null}
      </RecordPanel>
      <p dir="ltr" className="text-sm text-muted-foreground">
        Warranty terms for individual products live under{" "}
        <Link
          to="/warranties"
          search={{ tab: "policies" }}
          className="font-medium text-primary underline-offset-4 hover:underline focus-visible:underline"
        >
          Manage warranty terms
        </Link>
        . This page keeps the default terms used for new sales.
      </p>
      {!canEdit ? (
        <SettingsPermissionNotice>
          Only the owner can change these shop defaults. You can manage warranty
          terms.
        </SettingsPermissionNotice>
      ) : null}
    </section>
  )
}
