import { useBusinessAction } from "@/lib/use-business-action"
import { RecordPanel } from "@/components/ui/record-panel"
import { Edit02Icon, InformationCircleIcon } from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import { useQueryClient } from "@tanstack/react-query"
import { useRef, useState } from "react"
import { toast } from "sonner"

import { FormSheet } from "@/components/form-sheet"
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

import {
  ComparisonRows,
  SectionHeader,
  SettingsPermissionNotice,
  SuccessMessage,
} from "./settings-chrome"
import {
  errorMessage,
  warrantyDaysError,
  type EditorStage,
} from "./settings-model"

export function WarrantySection({
  settings,
  canEdit,
}: {
  settings: ShopSettings
  canEdit: boolean
}) {
  const businessAction = useBusinessAction()

  const savedDays = settings.warranty_duration_days?.toString() ?? ""
  const [editorOpen, setEditorOpen] = useState(false)
  const [stage, setStage] = useState<EditorStage>("edit")
  const [days, setDays] = useState(savedDays)
  const [terms, setTerms] = useState(settings.warranty_terms_text)
  const [pending, setPending] = useState(false)
  const [requestError, setRequestError] = useState<string | null>(null)
  const queryClient = useQueryClient()
  const daysInputRef = useRef<HTMLInputElement>(null)
  const reviewHeadingRef = useRef<HTMLHeadingElement>(null)
  const durationError = warrantyDaysError(days)
  const termsError =
    terms.length > 4000
      ? "Warranty terms must be 4,000 characters or fewer."
      : undefined
  const dirty = days !== savedDays || terms !== settings.warranty_terms_text

  function resetDraft() {
    setDays(savedDays)
    setTerms(settings.warranty_terms_text)
    setStage("edit")
    setRequestError(null)
  }

  function openEditor() {
    resetDraft()
    setEditorOpen(true)
  }

  const savedDuration = savedDays ? savedDays + " days" : "No fixed duration"
  const proposedDuration = days.trim()
    ? Number(days.trim()).toLocaleString() + " days"
    : "No fixed duration"

  return (
    <section
      className="flex min-w-0 flex-col gap-4"
      aria-labelledby="warranty-heading"
    >
      <SectionHeader
        id="warranty-heading"
        title="Warranty policy"
        description="Set the default policy for new warranty snapshots."
        action={
          canEdit ? (
            <Button type="button" onClick={openEditor}>
              <HugeiconsIcon
                icon={Edit02Icon}
                data-icon="inline-start"
                aria-hidden="true"
              />
              Edit policy
            </Button>
          ) : undefined
        }
      />
      <RecordPanel>
        <div className="border-b px-4 py-3">
          <h3 className="font-medium">Current policy</h3>
        </div>
        <dl className="divide-y">
          <div className="grid gap-1 px-4 py-3 @lg/settings:grid-cols-[11rem_minmax(0,1fr)]">
            <dt className="text-sm text-muted-foreground">Default duration</dt>
            <dd className="font-medium tabular-nums">{savedDuration}</dd>
          </div>
          <div className="grid gap-1 px-4 py-3 @lg/settings:grid-cols-[11rem_minmax(0,1fr)]">
            <dt className="text-sm text-muted-foreground">Warranty terms</dt>
            <dd className="break-words whitespace-pre-wrap" dir="auto">
              {settings.warranty_terms_text || "No terms saved"}
            </dd>
          </div>
        </dl>
      </RecordPanel>
      <p
        dir="ltr"
        className="flex items-start gap-2 text-sm text-muted-foreground"
      >
        <HugeiconsIcon
          icon={InformationCircleIcon}
          className="mt-0.5 size-4 shrink-0"
          aria-hidden="true"
        />
        Existing warranty snapshots retain the terms saved when they were
        created. Policy text is not legal guidance.
      </p>
      {!canEdit ? (
        <SettingsPermissionNotice>
          Only the owner can change warranty policy. Your role can still view
          the saved values.
        </SettingsPermissionNotice>
      ) : null}
      <FormSheet
        open={editorOpen}
        onOpenChange={setEditorOpen}
        title={
          stage === "edit"
            ? "Edit warranty policy"
            : stage === "review"
              ? "Review warranty changes"
              : "Warranty policy saved"
        }
        description={
          stage === "success"
            ? "The default policy for new snapshots has been refreshed."
            : "Step " + (stage === "edit" ? 1 : 2) + " of 2"
        }
        dirty={stage !== "success" && dirty}
        pending={pending}
        onDiscard={resetDraft}
        initialFocusRef={stage === "review" ? reviewHeadingRef : daysInputRef}
        footer={
          stage === "edit" ? (
            <>
              <Button
                type="button"
                variant="outline"
                disabled={pending}
                onClick={() => setEditorOpen(false)}
              >
                Cancel
              </Button>
              <Button
                type="button"
                disabled={Boolean(durationError || termsError) || !dirty}
                onClick={() => {
                  setStage("review")
                  requestAnimationFrame(() => reviewHeadingRef.current?.focus())
                }}
              >
                Review changes
              </Button>
            </>
          ) : stage === "review" ? (
            <>
              <Button
                type="button"
                variant="outline"
                disabled={pending}
                onClick={() => {
                  setStage("edit")
                  requestAnimationFrame(() => daysInputRef.current?.focus())
                }}
              >
                Back
              </Button>
              <Button
                type="button"
                disabled={pending}
                onClick={async () => {
                  setPending(true)
                  setRequestError(null)
                  try {
                    await businessAction(() =>
                      patchSettings({
                        warranty_duration_days: days.trim()
                          ? Number(days.trim())
                          : null,
                        warranty_terms_text: terms,
                      })
                    )
                    void queryClient.invalidateQueries({
                      queryKey: keys.settings,
                    })
                    setStage("success")
                    toast.success("Warranty policy saved")
                  } catch (error) {
                    setRequestError(errorMessage(error))
                  } finally {
                    setPending(false)
                  }
                }}
              >
                {pending ? (
                  <>
                    <Spinner data-icon="inline-start" /> Saving…
                  </>
                ) : (
                  "Save policy"
                )}
              </Button>
            </>
          ) : (
            <Button type="button" onClick={() => setEditorOpen(false)}>
              Done
            </Button>
          )
        }
      >
        {stage === "edit" ? (
          <FieldGroup density="comfortable">
            <Field>
              <FieldLabel htmlFor="warranty-days">
                Default duration in days
              </FieldLabel>
              <Input
                ref={daysInputRef}
                id="warranty-days"
                inputMode="numeric"
                value={days}
                onChange={(event) => {
                  setDays(event.target.value)
                  setRequestError(null)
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
              <FieldLabel htmlFor="warranty-terms">Warranty terms</FieldLabel>
              <Textarea
                id="warranty-terms"
                value={terms}
                onChange={(event) => {
                  setTerms(event.target.value)
                  setRequestError(null)
                }}
                maxLength={4001}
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
        ) : stage === "review" ? (
          <div className="flex flex-col gap-4">
            <h3
              ref={reviewHeadingRef}
              tabIndex={-1}
              className="font-heading text-lg font-semibold outline-none"
            >
              Confirm the new default policy
            </h3>
            <ComparisonRows
              rows={[
                {
                  label: "Duration",
                  saved: savedDuration,
                  proposed: proposedDuration,
                },
                {
                  label: "Terms",
                  saved: settings.warranty_terms_text || "No terms saved",
                  proposed:
                    terms === settings.warranty_terms_text
                      ? "Unchanged"
                      : terms || "No terms saved",
                },
              ]}
            />
            <p className="text-sm text-muted-foreground">
              Existing warranty snapshots retain their saved duration and terms.
            </p>
            {requestError ? (
              <ErrorAlert
                error={new Error(requestError)}
                title="Warranty policy was not saved"
              />
            ) : null}
          </div>
        ) : (
          <SuccessMessage
            title="Warranty policy saved"
            description="New warranty snapshots will use this default policy."
          />
        )}
      </FormSheet>
    </section>
  )
}
