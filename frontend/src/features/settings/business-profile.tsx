import { useRef, useState, type FormEvent } from "react"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import {
  Field,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
} from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select"
import { Button } from "@/components/ui/button"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { ErrorAlert, LoadingBlock } from "@/components/query-state"
import { businessQueryKey } from "@/lib/session-runtime"
import { useBusinessMutation } from "@/lib/use-business-mutation"
import { ApiRequestError } from "@/lib/http"
import { newIdempotencyKey } from "@/lib/idempotency"
import {
  fetchBusinessConfiguration,
  saveBusinessConfiguration,
  type BusinessConfiguration,
  type BusinessProfilePatch,
  type ConfigurationCommand,
} from "@/lib/business-configuration"
import { keys } from "@/lib/query-keys"
function profile(configuration: BusinessConfiguration): BusinessProfilePatch {
  const settings = configuration.settings
  return {
    shop_name: settings.shop_name,
    business_address: settings.business_address,
    business_phone: settings.business_phone,
    business_email: settings.business_email,
    document_template_default: settings.document_template_default,
    document_paper_default: settings.document_paper_default,
  }
}
export function BusinessProfileSection({
  canConfigure,
  onboarding = false,
  onOpenDocumentSettings,
}: {
  canConfigure: boolean
  onboarding?: boolean
  /**
   * Inside Settings the default document style and paper live in Invoices &
   * quotes; this opens that section instead of editing them here. Onboarding
   * (no Settings sections) keeps the two selects.
   */
  onOpenDocumentSettings?: (origin: HTMLElement) => void
}) {
  const query = useQuery({
    queryKey: businessQueryKey(["business", "configuration"]),
    queryFn: ({ signal }) => fetchBusinessConfiguration(signal),
    enabled: canConfigure,
    retry: false,
  })
  if (!canConfigure)
    return (
      <Alert>
        <AlertTitle>Business admin required</AlertTitle>
        <AlertDescription>
          Only an active business admin can save the business profile.
        </AlertDescription>
      </Alert>
    )
  if (query.isPending) return <LoadingBlock label="Loading business profile" />
  if (query.isError)
    return (
      <ErrorAlert
        error={query.error}
        title="Business profile unavailable"
        onRetry={() => void query.refetch()}
      />
    )
  return (
    <ProfileEditor
      initial={query.data}
      onboarding={onboarding}
      onOpenDocumentSettings={onboarding ? undefined : onOpenDocumentSettings}
      reload={async () => {
        const result = await query.refetch()
        if (!result.data || result.error)
          throw result.error ?? new Error("Business profile unavailable.")
        return result.data
      }}
    />
  )
}
function ProfileEditor({
  initial,
  onboarding,
  onOpenDocumentSettings,
  reload,
}: {
  initial: BusinessConfiguration
  onboarding: boolean
  onOpenDocumentSettings?: (origin: HTMLElement) => void
  reload: () => Promise<BusinessConfiguration>
}) {
  const [saved, setSaved] = useState(initial)
  const [draft, setDraft] = useState(() => profile(initial))
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [error, setError] = useState<unknown>(null)
  const [blocked, setBlocked] = useState(false)
  const [ambiguous, setAmbiguous] = useState<{
    command: ConfigurationCommand
    complete: boolean
  } | null>(null)
  const [notice, setNotice] = useState("")
  const [reloading, setReloading] = useState(false)
  const form = useRef<HTMLFormElement>(null)
  const lock = useRef(false)
  const client = useQueryClient()
  const mutation = useBusinessMutation({
    mutationFn: ({
      command,
      complete,
    }: {
      command: ConfigurationCommand
      complete: boolean
    }) => saveBusinessConfiguration(command, complete),
  })
  async function submit(event: FormEvent) {
    event.preventDefault()
    if (lock.current || blocked || reloading) return
    const next: Record<string, string> = {}
    if (!draft.shop_name.trim()) next.shop_name = "Enter your business name."
    if (
      draft.business_email?.trim() &&
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(draft.business_email.trim())
    )
      next.business_email = "Enter a valid email address or leave it blank."
    setErrors(next)
    const first = Object.keys(next)[0]
    if (first) {
      form.current
        ?.querySelector<HTMLInputElement>(`[name="${first}"]`)
        ?.focus()
      return
    }
    const operation = ambiguous ?? {
      command: {
        expected_version: saved.settings.configuration_version,
        idempotency_key: newIdempotencyKey("business-profile"),
        settings: {
          ...draft,
          shop_name: draft.shop_name.trim(),
          business_email: draft.business_email?.trim() ?? "",
        },
      },
      complete: onboarding,
    }
    lock.current = true
    setError(null)
    setNotice("")
    try {
      const result = await mutation.mutateAsync(operation)
      if (result.business_id !== initial.business_id)
        throw new Error(
          "The saved profile belongs to another business. Recheck access."
        )
      setSaved(result)
      setDraft(profile(result))
      setAmbiguous(null)
      setNotice(
        result.settings.onboarding_completed_at && onboarding
          ? "Business profile saved and setup marked complete. Review stock and accounting readiness before trading."
          : "Business profile saved. Previously issued documents keep their original snapshots."
      )
      client.setQueryData(
        businessQueryKey(["business", "configuration"]),
        result
      )
      void client.invalidateQueries({ queryKey: keys.settings })
      void client.invalidateQueries({
        queryKey: businessQueryKey(["auth", "businesses"]),
      })
    } catch (failure) {
      setError(failure)
      if (failure instanceof ApiRequestError && failure.status === 409) {
        setBlocked(true)
        setAmbiguous(null)
      } else if (
        failure instanceof ApiRequestError &&
        (failure.status === 0 || failure.status >= 500)
      )
        setAmbiguous(operation)
      if (failure instanceof ApiRequestError)
        setErrors({ ...failure.fieldErrors })
    } finally {
      lock.current = false
    }
  }
  const frozen = mutation.isPending || Boolean(ambiguous) || reloading
  return (
    <form
      ref={form}
      noValidate
      onSubmit={(event) => void submit(event)}
      className="flex min-w-0 flex-col gap-4"
    >
      <div>
        <h2 className="font-heading text-lg font-semibold">Business profile</h2>
        <p className="mt-1 text-sm text-muted-foreground">
          Current contact details and defaults for future documents. QAR · not a
          tax invoice.
        </p>
      </div>
      {error ? (
        <ErrorAlert
          error={error}
          recovery={
            blocked
              ? "Your proposed fields are retained. Load the current saved version and review before trying again."
              : ambiguous
                ? "The result is uncertain. Retry keeps the original request and fields."
                : undefined
          }
        />
      ) : null}
      {notice ? (
        <p role="status" className="text-sm">
          {notice}
        </p>
      ) : null}
      {blocked ? (
        <Button
          type="button"
          variant="outline"
          disabled={reloading}
          onClick={async () => {
            setReloading(true)
            try {
              const latest = await reload()
              setSaved(latest)
              setBlocked(false)
              setError(null)
              setNotice(
                "Latest saved profile loaded. Your proposed fields remain; compare them before saving."
              )
            } catch (failure) {
              setError(failure)
            } finally {
              setReloading(false)
            }
          }}
        >
          Load latest profile for review
        </Button>
      ) : null}
      <FieldGroup density="form-compact">
        {(
          [
            {
              key: "shop_name",
              label: "Business name",
              max: 160,
              type: "text",
            },
            {
              key: "business_address",
              label: "Business address",
              max: 2000,
              type: "textarea",
            },
            {
              key: "business_phone",
              label: "Business phone",
              max: 80,
              type: "tel",
            },
            {
              key: "business_email",
              label: "Business email",
              max: 254,
              type: "email",
            },
          ] as const
        ).map((field) => (
          <Field
            key={field.key}
            data-invalid={Boolean(errors[field.key]) || undefined}
          >
            <FieldLabel htmlFor={`profile-${field.key}`}>
              {field.label}
              {field.key !== "shop_name" ? " (optional)" : ""}
            </FieldLabel>
            {field.type === "textarea" ? (
              <Textarea
                id={`profile-${field.key}`}
                name={field.key}
                value={draft[field.key] ?? ""}
                maxLength={field.max}
                disabled={frozen}
                onChange={(event) =>
                  setDraft({ ...draft, [field.key]: event.target.value })
                }
              />
            ) : (
              <Input
                id={`profile-${field.key}`}
                name={field.key}
                type={field.type}
                value={draft[field.key] ?? ""}
                required={field.key === "shop_name"}
                maxLength={field.max}
                disabled={frozen}
                aria-invalid={Boolean(errors[field.key])}
                aria-describedby={
                  errors[field.key] ? `profile-${field.key}-error` : undefined
                }
                onChange={(event) => {
                  setDraft({ ...draft, [field.key]: event.target.value })
                  setErrors({ ...errors, [field.key]: "" })
                }}
              />
            )}
            {errors[field.key] ? (
              <FieldError id={`profile-${field.key}-error`}>
                {errors[field.key]}
              </FieldError>
            ) : null}
            {notice.startsWith("Latest saved") &&
            draft[field.key] !== profile(saved)[field.key] ? (
              <FieldDescription>
                Currently saved: {profile(saved)[field.key] || "Not provided"}
              </FieldDescription>
            ) : null}
          </Field>
        ))}
        {onOpenDocumentSettings ? (
          <p className="text-sm text-muted-foreground">
            Default document style and paper are in{" "}
            <Button
              type="button"
              variant="link"
              size="text-link"
              onClick={(event) => onOpenDocumentSettings(event.currentTarget)}
            >
              Invoices & quotes
            </Button>
            , with numbering, payment details and the logo.
          </p>
        ) : (
          <>
            <Field>
              <FieldLabel htmlFor="profile-template">
                Default document style
              </FieldLabel>
              <NativeSelect
                id="profile-template"
                value={draft.document_template_default}
                disabled={frozen}
                onChange={(event) => {
                  const value = event.target.value
                  if (value === "simple" || value === "detailed")
                    setDraft({ ...draft, document_template_default: value })
                }}
              >
                <NativeSelectOption value="simple">
                  Simple receipt
                </NativeSelectOption>
                <NativeSelectOption value="detailed">
                  Detailed invoice
                </NativeSelectOption>
              </NativeSelect>
              <FieldDescription>
                Browser print preferences can override this default for each
                staff member.
              </FieldDescription>
            </Field>
            <Field>
              <FieldLabel htmlFor="profile-paper">Default paper</FieldLabel>
              <NativeSelect
                id="profile-paper"
                value={draft.document_paper_default}
                disabled={frozen}
                onChange={(event) => {
                  const value = event.target.value
                  if (value === "a4" || value === "a5" || value === "thermal")
                    setDraft({ ...draft, document_paper_default: value })
                }}
              >
                <NativeSelectOption value="a4">A4</NativeSelectOption>
                <NativeSelectOption value="a5">A5</NativeSelectOption>
                <NativeSelectOption value="thermal">
                  80 mm thermal
                </NativeSelectOption>
              </NativeSelect>
            </Field>
          </>
        )}
        <Button
          type="submit"
          disabled={mutation.isPending || blocked || reloading}
        >
          {mutation.isPending
            ? "Saving…"
            : ambiguous
              ? "Retry the same profile request"
              : onboarding
                ? "Save and complete business setup"
                : "Save business profile"}
        </Button>
      </FieldGroup>
    </form>
  )
}
