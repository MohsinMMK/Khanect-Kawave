import { useCallback, useRef, useState, type FormEvent } from "react"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { useRouter } from "@tanstack/react-router"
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
import { RecordPanel } from "@/components/ui/record-panel"
import { Spinner } from "@/components/ui/spinner"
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
import { readCurrentSession } from "@/lib/session-api"
import type { RouterContext } from "@/routes/__root"
import { useReportSettingsDirty } from "./settings-dirty"
import { SHOP_NAME_LIMIT_MESSAGE, shopNameByteLength } from "./settings-model"

/**
 * Re-read the signed-in session the way the setup wizard does after a save:
 * a fresh `keys.me` fetch through `readCurrentSession`. That adopts the user
 * without `beginCheck`, so a new business name updates the sidebar and a
 * name-only change does not advance the session epoch.
 */
function useRefreshSidebarName() {
  const router = useRouter()
  const workspaceClient = useQueryClient()
  return useCallback(async () => {
    const context = router.options.context as Partial<RouterContext>
    const authClient =
      context.authQueryClient ?? context.queryClient ?? workspaceClient
    await authClient.cancelQueries({ queryKey: keys.me })
    const user = await authClient.fetchQuery({
      queryKey: keys.me,
      queryFn: readCurrentSession,
      staleTime: 0,
    })
    if (!user) throw new Error("The signed-in session could not be read.")
    return user
  }, [router, workspaceClient])
}

/**
 * Publish a shop name only after the session read succeeds. A failed read
 * leaves the previous name unpublished so a later save can try again, and
 * does not enter the checking phase.
 */
function usePublishShopName(initialName: string) {
  const refreshSidebarName = useRefreshSidebarName()
  const published = useRef(initialName)
  const pending = useRef<string | null>(null)
  return useCallback(
    (name: string) => {
      if (name === published.current || name === pending.current) return
      pending.current = name
      void refreshSidebarName().then(
        () => {
          if (pending.current !== name) return
          published.current = name
          pending.current = null
        },
        () => {
          if (pending.current === name) pending.current = null
        }
      )
    },
    [refreshSidebarName]
  )
}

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
  if (!onboarding && onOpenDocumentSettings) {
    return (
      <SettingsProfileCards
        initial={initial}
        onOpenDocumentSettings={onOpenDocumentSettings}
        reload={reload}
      />
    )
  }
  return (
    <SingleProfileForm
      initial={initial}
      onboarding={onboarding}
      reload={reload}
    />
  )
}

type ProfileCardKey =
  | "shop_name"
  | "business_address"
  | "business_phone"
  | "business_email"

function pickCardFields(
  settings: BusinessConfiguration["settings"]
): Record<ProfileCardKey, string> {
  return {
    shop_name: settings.shop_name,
    business_address: settings.business_address ?? "",
    business_phone: settings.business_phone ?? "",
    business_email: settings.business_email ?? "",
  }
}

function validateProfileCard(
  card: "name" | "contact",
  draft: Record<ProfileCardKey, string>
): Record<string, string> {
  const next: Record<string, string> = {}
  if (card === "name") {
    const trimmed = draft.shop_name.trim()
    if (!trimmed) next.shop_name = "Enter your business name."
    else if (shopNameByteLength(trimmed) > 120)
      next.shop_name = SHOP_NAME_LIMIT_MESSAGE
  } else if (
    draft.business_email.trim() &&
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(draft.business_email.trim())
  ) {
    next.business_email = "Enter a valid email address or leave it blank."
  }
  return next
}

/**
 * Settings › Business: the name and the contact details edit inline in
 * separate cards, each with its own Save scoped to its fields. Each save
 * sends only that card's changed fields with the expected version, so an
 * unsaved contact edit is never overwritten by saving the name.
 */
function SettingsProfileCards({
  initial,
  onOpenDocumentSettings,
  reload,
}: {
  initial: BusinessConfiguration
  onOpenDocumentSettings: (origin: HTMLElement) => void
  reload: () => Promise<BusinessConfiguration>
}) {
  const [saved, setSaved] = useState(initial)
  const client = useQueryClient()
  const publishShopName = usePublishShopName(initial.settings.shop_name)

  function handleSaved(result: BusinessConfiguration) {
    if (result.business_id !== initial.business_id)
      throw new Error(
        "The saved profile belongs to another business. Recheck access."
      )
    setSaved(result)
    client.setQueryData(businessQueryKey(["business", "configuration"]), result)
    void client.invalidateQueries({ queryKey: keys.settings })
    void client.invalidateQueries({
      queryKey: businessQueryKey(["auth", "businesses"]),
    })
    publishShopName(result.settings.shop_name)
  }

  async function handleReload(): Promise<BusinessConfiguration> {
    const latest = await reload()
    setSaved(latest)
    publishShopName(latest.settings.shop_name)
    return latest
  }

  return (
    <div className="flex min-w-0 flex-col gap-4">
      <div>
        <h2 className="font-heading text-lg font-semibold">Business profile</h2>
        <p className="mt-1 text-sm text-muted-foreground">
          Current contact details and defaults for future documents. QAR · not a
          tax invoice.
        </p>
      </div>
      <ProfileSettingsCard
        card="name"
        dirtyId="business-name"
        title="Business name"
        saveLabel="Save business name"
        saved={saved}
        onSaved={handleSaved}
        onReload={handleReload}
      />
      <ProfileSettingsCard
        card="contact"
        dirtyId="business-contact"
        title="Contact details"
        saveLabel="Save contact details"
        saved={saved}
        onSaved={handleSaved}
        onReload={handleReload}
      />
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
    </div>
  )
}

function ProfileSettingsCard({
  card,
  dirtyId,
  title,
  saveLabel,
  saved,
  onSaved,
  onReload,
}: {
  card: "name" | "contact"
  dirtyId: string
  title: string
  saveLabel: string
  saved: BusinessConfiguration
  onSaved: (result: BusinessConfiguration) => void
  onReload: () => Promise<BusinessConfiguration>
}) {
  const fieldList: readonly ProfileCardKey[] =
    card === "name"
      ? ["shop_name"]
      : ["business_address", "business_phone", "business_email"]
  const [draft, setDraft] = useState(() => pickCardFields(saved.settings))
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
  const mutation = useBusinessMutation({
    mutationFn: ({
      command,
      complete,
    }: {
      command: ConfigurationCommand
      complete: boolean
    }) => saveBusinessConfiguration(command, complete),
  })
  const dirty = fieldList.some(
    (key) => (draft[key] ?? "") !== (saved.settings[key] ?? "")
  )
  // A retained uncertain operation is unsaved work even when the draft
  // matches the reloaded saved values, so Retry stays guarded on leave.
  useReportSettingsDirty(dirtyId, dirty || ambiguous !== null)

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (lock.current || blocked || reloading) return
    // An uncertain outcome keeps its exact retained command: resubmit it with
    // the same idempotency key before any validation or change detection, even
    // when a reload made the draft match the saved values.
    const retained = ambiguous
    if (!retained) {
      const next = validateProfileCard(card, draft)
      setErrors(next)
      const first = Object.keys(next)[0]
      if (first) {
        form.current
          ?.querySelector<HTMLInputElement>(`[name="${first}"]`)
          ?.focus()
        return
      }
    }
    // Only this card's changed fields; the server keeps omitted fields.
    const changed: Partial<BusinessProfilePatch> = {}
    for (const key of fieldList) {
      const value = draft[key] ?? ""
      if (value === (saved.settings[key] ?? "")) continue
      changed[key] =
        key === "shop_name" || key === "business_email" ? value.trim() : value
    }
    if (!retained && Object.keys(changed).length === 0) return
    const operation = retained ?? {
      command: {
        expected_version: saved.settings.configuration_version,
        idempotency_key: newIdempotencyKey(`business-profile-${card}`),
        // Same command shape; only this card's fields are present.
        settings: changed as BusinessProfilePatch,
      },
      complete: false,
    }
    lock.current = true
    setError(null)
    setNotice("")
    try {
      const result = await mutation.mutateAsync(operation)
      onSaved(result)
      setDraft(pickCardFields(result.settings))
      setAmbiguous(null)
      setNotice(
        "Business profile saved. Previously issued documents keep their original snapshots."
      )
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
  const cardFields: ReadonlyArray<{
    key: ProfileCardKey
    label: string
    type: "text" | "textarea" | "tel" | "email"
  }> =
    card === "name"
      ? [{ key: "shop_name", label: "Business name", type: "text" }]
      : [
          {
            key: "business_address",
            label: "Business address (optional)",
            type: "textarea",
          },
          {
            key: "business_phone",
            label: "Business phone (optional)",
            type: "tel",
          },
          {
            key: "business_email",
            label: "Business email (optional)",
            type: "email",
          },
        ]
  return (
    <RecordPanel padding="default" spacing="default" className="flex flex-col">
      <form
        ref={form}
        noValidate
        onSubmit={(event) => void submit(event)}
        className="flex min-w-0 flex-col gap-4"
      >
        <h3 className="font-medium">{title}</h3>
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
                await onReload()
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
          {cardFields.map((field) => (
            <Field
              key={field.key}
              data-invalid={Boolean(errors[field.key]) || undefined}
            >
              <FieldLabel htmlFor={`profile-${card}-${field.key}`}>
                {field.label}
              </FieldLabel>
              {field.type === "textarea" ? (
                <Textarea
                  id={`profile-${card}-${field.key}`}
                  name={field.key}
                  value={draft[field.key] ?? ""}
                  disabled={frozen}
                  onChange={(event) =>
                    setDraft({ ...draft, [field.key]: event.target.value })
                  }
                />
              ) : (
                <Input
                  id={`profile-${card}-${field.key}`}
                  name={field.key}
                  type={field.type}
                  value={draft[field.key] ?? ""}
                  required={field.key === "shop_name"}
                  disabled={frozen}
                  aria-invalid={Boolean(errors[field.key])}
                  aria-describedby={
                    errors[field.key]
                      ? `profile-${card}-${field.key}-error`
                      : undefined
                  }
                  onChange={(event) => {
                    setDraft({ ...draft, [field.key]: event.target.value })
                    setErrors({ ...errors, [field.key]: "" })
                  }}
                />
              )}
              {errors[field.key] ? (
                <FieldError id={`profile-${card}-${field.key}-error`}>
                  {errors[field.key]}
                </FieldError>
              ) : null}
              {notice.startsWith("Latest saved") &&
              draft[field.key] !== (saved.settings[field.key] ?? "") ? (
                <FieldDescription>
                  Currently saved:{" "}
                  {(saved.settings[field.key] as string) || "Not provided"}
                </FieldDescription>
              ) : null}
            </Field>
          ))}
          <div className="flex flex-wrap items-center gap-3">
            <Button
              type="submit"
              disabled={
                mutation.isPending ||
                blocked ||
                reloading ||
                (!ambiguous && !dirty)
              }
            >
              {mutation.isPending ? (
                <>
                  <Spinner data-icon="inline-start" /> Saving…
                </>
              ) : ambiguous ? (
                "Retry the same profile request"
              ) : (
                saveLabel
              )}
            </Button>
            {dirty && !frozen && !blocked ? (
              <Button
                type="button"
                variant="ghost"
                onClick={() => {
                  setDraft(pickCardFields(saved.settings))
                  setErrors({})
                  setError(null)
                  setNotice("")
                }}
              >
                Discard changes
              </Button>
            ) : null}
            <span className="text-sm text-muted-foreground" aria-live="polite">
              {dirty ? "Unsaved changes." : "No unsaved changes."}
            </span>
          </div>
        </FieldGroup>
      </form>
    </RecordPanel>
  )
}

function SingleProfileForm({
  initial,
  onboarding,
  reload,
}: {
  initial: BusinessConfiguration
  onboarding: boolean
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
  const publishShopName = usePublishShopName(initial.settings.shop_name)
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
    const trimmedName = draft.shop_name.trim()
    if (!trimmedName) next.shop_name = "Enter your business name."
    else if (shopNameByteLength(trimmedName) > 120)
      next.shop_name = SHOP_NAME_LIMIT_MESSAGE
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
      publishShopName(result.settings.shop_name)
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
              publishShopName(latest.settings.shop_name)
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
                maxLength={"max" in field ? field.max : undefined}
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
                maxLength={"max" in field ? field.max : undefined}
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
            Browser print preferences can override this default for each staff
            member.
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
