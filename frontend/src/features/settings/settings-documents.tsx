import {
  useEffect,
  useId,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from "react"
import { useQueryClient } from "@tanstack/react-query"
import {
  ArrowDown01Icon,
  InformationCircleIcon,
  Upload01Icon,
} from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import { toast } from "sonner"

import { ErrorAlert } from "@/components/query-state"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import { Button } from "@/components/ui/button"
import {
  Field,
  FieldContent,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
  FieldLegend,
  FieldSet,
} from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select"
import { RecordPanel } from "@/components/ui/record-panel"
import { Spinner } from "@/components/ui/spinner"
import { Switch } from "@/components/ui/switch"
import { Textarea } from "@/components/ui/textarea"
import {
  businessLogoUrl,
  fetchSettings,
  patchDocumentSettings,
  removeBusinessLogo,
  uploadBusinessLogo,
} from "@/lib/api"
import { ApiRequestError } from "@/lib/http"
import { keys } from "@/lib/query-keys"
import { businessQueryKey } from "@/lib/session-runtime"
import type { ShopSettings } from "@/lib/types"
import { useBusinessAction } from "@/lib/use-business-action"

import {
  characterCount,
  DOCUMENT_TEXT_LIMITS,
  documentSettingsDraft,
  documentSettingsErrors,
  documentSettingsPatch,
  exampleDocumentNumber,
  fileToBase64,
  LOGO_TYPES,
  logoFileError,
  NUMBER_PREFIX_MAX_LENGTH,
  patchFieldCount,
  QUOTE_VALIDITY_MAX_DAYS,
  type DocumentSettingsDraft,
  type DocumentSettingsErrors,
  type DocumentTextField,
  type LogoMime,
} from "./document-settings-model"
import { useReportSettingsDirty } from "./settings-dirty"
import { SectionHeader, SettingsPermissionNotice } from "./settings-chrome"

const PAPER_LABELS = { a4: "A4", a5: "A5", thermal: "80 mm thermal" } as const
const TEMPLATE_LABELS = {
  simple: "Simple receipt",
  detailed: "Detailed invoice",
} as const

function isVersionConflict(error: unknown): boolean {
  return error instanceof ApiRequestError && error.status === 409
}

/**
 * Settings › Invoices & quotes: defaults, payment details, receipt text,
 * numbering prefixes, PDF defaults and the logo. Owners and accountants edit
 * with the settings `configuration_version` (compare-and-set); other roles
 * see the saved values. Issued documents keep what they froze at issue.
 */
export function DocumentSettingsSection({
  settings,
  canEdit,
}: {
  settings: ShopSettings
  canEdit: boolean
}) {
  const client = useQueryClient()
  const businessAction = useBusinessAction()
  // Local baseline: only our own results or an explicit reload replace it,
  // so the expected version always matches what the form was compared with.
  const [saved, setSaved] = useState(settings)
  const [draft, setDraft] = useState(() => documentSettingsDraft(settings))
  const [serverErrors, setServerErrors] = useState<DocumentSettingsErrors>({})
  const [requestError, setRequestError] = useState<unknown>(null)
  const [conflict, setConflict] = useState(false)
  const [comparing, setComparing] = useState(false)
  const [reloading, setReloading] = useState(false)
  const [pending, setPending] = useState(false)
  const [notice, setNotice] = useState("")
  const formRef = useRef<HTMLFormElement>(null)
  const version = saved.configuration_version
  // Local checks first; a server field error shows until that field changes.
  const errors: DocumentSettingsErrors = {
    ...documentSettingsErrors(draft),
    ...Object.fromEntries(
      Object.entries(serverErrors).filter(([, message]) => message)
    ),
  }
  const hasErrors = Object.values(errors).some(Boolean)
  const patch =
    version === undefined ? null : documentSettingsPatch(draft, saved, version)
  const changes = patch ? patchFieldCount(patch) : 0
  const savedDraft = documentSettingsDraft(saved)
  const changedFields: ReadonlySet<string> = patch
    ? new Set(Object.keys(patch))
    : new Set()
  useReportSettingsDirty("documents", canEdit && changes > 0)

  function update<K extends keyof DocumentSettingsDraft>(
    field: K,
    value: DocumentSettingsDraft[K]
  ) {
    setDraft((current) => ({ ...current, [field]: value }))
    setServerErrors((current) => ({ ...current, [field]: undefined }))
    setNotice("")
  }

  /** Publishes a server result to every settings reader. */
  function publish(result: ShopSettings) {
    setSaved(result)
    client.setQueryData(keys.settings, result)
    void client.invalidateQueries({ queryKey: keys.settings })
    // Business profile edits the same configuration version; make it reload.
    client.removeQueries({
      queryKey: businessQueryKey(["business", "configuration"]),
    })
  }

  function reportConflict(error: unknown) {
    setRequestError(error)
    setConflict(true)
  }

  async function reloadLatest() {
    setReloading(true)
    try {
      const latest = await client.fetchQuery({
        queryKey: keys.settings,
        queryFn: fetchSettings,
        staleTime: 0,
      })
      setSaved(latest)
      setConflict(false)
      setRequestError(null)
      setComparing(true)
      setNotice(
        "Latest saved settings loaded. Your changes are kept; fields that differ show the saved value. Check them, then save again."
      )
    } catch (error) {
      setRequestError(error)
    } finally {
      setReloading(false)
    }
  }

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (!canEdit || pending || conflict || !patch) return
    if (hasErrors) {
      const first = Object.entries(errors).find(([, value]) => value)?.[0]
      formRef.current?.querySelector<HTMLElement>(`[name="${first}"]`)?.focus()
      return
    }
    if (!changes) return
    setPending(true)
    setRequestError(null)
    setNotice("")
    try {
      const result = await businessAction(() => patchDocumentSettings(patch))
      publish(result)
      setDraft(documentSettingsDraft(result))
      setComparing(false)
      setNotice(
        "Invoices & quotes settings saved. New invoices and quotes use them; invoices and quotes already saved or sent keep their old details."
      )
      toast.success("Invoices & quotes settings saved")
    } catch (error) {
      if (isVersionConflict(error)) reportConflict(error)
      else {
        setRequestError(error)
        if (error instanceof ApiRequestError)
          setServerErrors(error.fieldErrors as DocumentSettingsErrors)
      }
    } finally {
      setPending(false)
    }
  }

  const frozen = !canEdit || pending || reloading

  function textField(
    field: DocumentTextField,
    label: string,
    description: string
  ) {
    const id = `documents-${field}`
    const limit = DOCUMENT_TEXT_LIMITS[field]
    return (
      <Field data-invalid={Boolean(errors[field]) || undefined}>
        <FieldLabel htmlFor={id}>{label}</FieldLabel>
        <Textarea
          id={id}
          name={field}
          value={draft[field]}
          dir="auto"
          disabled={frozen}
          aria-invalid={Boolean(errors[field]) || undefined}
          aria-describedby={`${id}-help${errors[field] ? ` ${id}-error` : ""}`}
          onChange={(event) => update(field, event.target.value)}
        />
        <FieldDescription id={`${id}-help`}>
          {description} {characterCount(draft[field].trim()).toLocaleString()}{" "}
          of {limit.toLocaleString()} characters.
        </FieldDescription>
        <SavedValue
          show={comparing && draft[field].trim() !== savedDraft[field].trim()}
          value={savedDraft[field]}
        />
        <FieldError id={`${id}-error`}>{errors[field]}</FieldError>
      </Field>
    )
  }

  return (
    <section
      className="flex min-w-0 flex-col gap-4"
      aria-labelledby="documents-heading"
    >
      <SectionHeader
        id="documents-heading"
        title="Invoices & quotes"
        description="Defaults, payment details, receipt text, numbering, PDF defaults and logo for new invoices and quotes."
      />
      <p className="flex items-start gap-2 text-sm text-muted-foreground">
        <HugeiconsIcon
          icon={InformationCircleIcon}
          className="mt-0.5 size-4 shrink-0"
          aria-hidden="true"
        />
        Changes apply to invoices and quotes made from now on. Ones already
        saved or sent keep their payment details, footer, return policy and
        logo.
      </p>
      {!canEdit ? (
        <SettingsPermissionNotice>
          Only the owner or an accountant can change invoice and quote settings.
          Your role can still view the saved values.
        </SettingsPermissionNotice>
      ) : null}
      {canEdit && version === undefined ? (
        <Alert variant="destructive">
          <AlertTitle>Could not load invoice settings</AlertTitle>
          <AlertDescription>
            The settings did not load completely, so they cannot be saved
            safely. Reload Settings and try again.
          </AlertDescription>
        </Alert>
      ) : null}
      {requestError ? (
        <ErrorAlert
          error={requestError}
          title={
            conflict
              ? "Settings changed elsewhere"
              : "Invoices & quotes settings were not saved"
          }
          recovery={
            conflict
              ? "Someone saved these settings after you opened them. Your changes are kept: load the latest settings, compare, then save again."
              : undefined
          }
        />
      ) : null}
      {conflict ? (
        <Button
          type="button"
          variant="outline"
          className="self-start"
          disabled={reloading}
          onClick={() => void reloadLatest()}
        >
          {reloading ? <Spinner data-icon="inline-start" /> : null}
          Load latest settings
        </Button>
      ) : null}
      {notice ? (
        <p role="status" className="text-sm">
          {notice}
        </p>
      ) : null}
      <LogoPanel
        saved={saved}
        canEdit={canEdit && version !== undefined && !conflict}
        onSaved={(result) => {
          publish(result)
          setNotice("")
        }}
        onConflict={reportConflict}
      />
      <form
        ref={formRef}
        noValidate
        onSubmit={(event) => void submit(event)}
        className="flex min-w-0 flex-col gap-4"
        aria-label="Invoice and quote settings"
      >
        {/* No disabled fieldset: the collapsible group triggers stay
            interactive for read-only roles, so every control below carries
            its own disabled state instead. */}
        <div className="flex min-w-0 flex-col gap-4">
          <RecordPanel padding="default">
            <FieldSet density="form">
              <FieldLegend>Defaults</FieldLegend>
              <FieldDescription>
                Prefilled when staff start a document; they can edit them each
                time.
              </FieldDescription>
              <FieldGroup density="form-compact">
                <Field
                  data-invalid={
                    Boolean(errors.quote_validity_days) || undefined
                  }
                >
                  <FieldLabel htmlFor="documents-quote_validity_days">
                    Quote validity (days)
                  </FieldLabel>
                  <Input
                    id="documents-quote_validity_days"
                    name="quote_validity_days"
                    inputMode="numeric"
                    autoComplete="off"
                    className="max-w-40"
                    disabled={frozen}
                    value={draft.quote_validity_days}
                    aria-invalid={
                      Boolean(errors.quote_validity_days) || undefined
                    }
                    aria-describedby="documents-quote_validity_days-help"
                    onChange={(event) =>
                      update("quote_validity_days", event.target.value)
                    }
                  />
                  <FieldDescription id="documents-quote_validity_days-help">
                    “Valid until” is filled in to the end of that Qatar day when
                    a quote is sent. 1 to {QUOTE_VALIDITY_MAX_DAYS}; leave blank
                    to keep the seven-day default.
                  </FieldDescription>
                  <SavedValue
                    show={
                      comparing &&
                      draft.quote_validity_days.trim() !==
                        savedDraft.quote_validity_days
                    }
                    value={savedDraft.quote_validity_days}
                  />
                  <FieldError>{errors.quote_validity_days}</FieldError>
                </Field>
                {textField(
                  "invoice_default_notes",
                  "Default invoice notes (shown to customer)",
                  "Fills in the notes shown to the customer on a new invoice."
                )}
                {textField(
                  "quote_default_terms",
                  "Default quote terms",
                  "Fills in the terms when a quote is sent."
                )}
              </FieldGroup>
            </FieldSet>
          </RecordPanel>
          <DocumentGroup
            title="Payment details"
            changed={changedFields.has("payment_details_text")}
            hasError={Boolean(errors.payment_details_text)}
          >
            <FieldGroup density="form-compact">
              {textField(
                "payment_details_text",
                "Payment details printed on invoices",
                "Bank or payment details, one per line. Printed on each invoice and quote; ones already saved or sent keep their original text."
              )}
            </FieldGroup>
          </DocumentGroup>
          <DocumentGroup
            title="Receipt"
            changed={
              changedFields.has("receipt_footer_text") ||
              changedFields.has("return_policy_text") ||
              changedFields.has("receipt_shows_reference_notes")
            }
            hasError={Boolean(
              errors.receipt_footer_text || errors.return_policy_text
            )}
          >
            <FieldGroup density="form-compact">
              {textField(
                "receipt_footer_text",
                "Footer message",
                "A short closing line, for example a thank-you."
              )}
              {textField(
                "return_policy_text",
                "Return policy",
                "Printed on invoices, receipts and quotes. Not legal guidance."
              )}
              <Field orientation="horizontal">
                <FieldContent>
                  <FieldLabel
                    id="documents-receipt-flag-label"
                    htmlFor="documents-receipt_shows_reference_notes"
                  >
                    Show customer reference and notes on simple receipts
                  </FieldLabel>
                  <FieldDescription id="documents-receipt-flag-help">
                    The Simple receipt then also prints the customer reference
                    and notes. Detailed invoices always show them.
                  </FieldDescription>
                </FieldContent>
                <Switch
                  id="documents-receipt_shows_reference_notes"
                  name="receipt_shows_reference_notes"
                  aria-labelledby="documents-receipt-flag-label"
                  aria-describedby="documents-receipt-flag-help"
                  checked={draft.receipt_shows_reference_notes}
                  disabled={frozen}
                  onCheckedChange={(checked) =>
                    update("receipt_shows_reference_notes", checked)
                  }
                />
              </Field>
            </FieldGroup>
          </DocumentGroup>
          <DocumentGroup
            title="Document numbers"
            changed={
              changedFields.has("invoice_number_prefix") ||
              changedFields.has("quote_number_prefix")
            }
            hasError={Boolean(
              errors.invoice_number_prefix || errors.quote_number_prefix
            )}
          >
            <p className="text-sm text-muted-foreground">
              Applies to new invoices and quotes only. Existing numbers never
              change, and returns, credit notes and other documents keep their
              usual numbers.
            </p>
            <FieldGroup density="form-compact" layout="responsive-two-column">
              <PrefixField
                field="invoice_number_prefix"
                label="Invoice number start"
                kind="invoice"
                draft={draft}
                savedValue={savedDraft.invoice_number_prefix}
                comparing={comparing}
                error={errors.invoice_number_prefix}
                disabled={frozen}
                onChange={(value) => update("invoice_number_prefix", value)}
              />
              <PrefixField
                field="quote_number_prefix"
                label="Quote number start"
                kind="quote"
                draft={draft}
                savedValue={savedDraft.quote_number_prefix}
                comparing={comparing}
                error={errors.quote_number_prefix}
                disabled={frozen}
                onChange={(value) => update("quote_number_prefix", value)}
              />
            </FieldGroup>
          </DocumentGroup>
          <RecordPanel padding="default">
            <FieldSet density="form">
              <FieldLegend>PDF style and paper</FieldLegend>
              <FieldDescription>
                Defaults for Print / PDF. Staff can still choose another style
                or paper for each document, and their browser may remember it.
              </FieldDescription>
              <FieldGroup density="form-compact" layout="responsive-two-column">
                <Field>
                  <FieldLabel htmlFor="documents-template">
                    Default document style
                  </FieldLabel>
                  <NativeSelect
                    id="documents-template"
                    name="document_template_default"
                    disabled={frozen}
                    value={draft.document_template_default}
                    onChange={(event) => {
                      const value = event.target.value
                      if (value === "simple" || value === "detailed")
                        update("document_template_default", value)
                    }}
                  >
                    <NativeSelectOption value="simple">
                      {TEMPLATE_LABELS.simple}
                    </NativeSelectOption>
                    <NativeSelectOption value="detailed">
                      {TEMPLATE_LABELS.detailed}
                    </NativeSelectOption>
                  </NativeSelect>
                </Field>
                <Field>
                  <FieldLabel htmlFor="documents-paper">
                    Default paper
                  </FieldLabel>
                  <NativeSelect
                    id="documents-paper"
                    name="document_paper_default"
                    disabled={frozen}
                    value={draft.document_paper_default}
                    onChange={(event) => {
                      const value = event.target.value
                      if (
                        value === "a4" ||
                        value === "a5" ||
                        value === "thermal"
                      )
                        update("document_paper_default", value)
                    }}
                  >
                    {(["a4", "a5", "thermal"] as const).map((paper) => (
                      <NativeSelectOption key={paper} value={paper}>
                        {PAPER_LABELS[paper]}
                      </NativeSelectOption>
                    ))}
                  </NativeSelect>
                </Field>
              </FieldGroup>
            </FieldSet>
          </RecordPanel>
        </div>
        {canEdit ? (
          <div className="flex flex-wrap items-center gap-3">
            <Button
              type="submit"
              disabled={
                pending || reloading || conflict || !patch || changes === 0
              }
            >
              {pending ? (
                <>
                  <Spinner data-icon="inline-start" /> Saving…
                </>
              ) : (
                "Save invoice & quote settings"
              )}
            </Button>
            {changes > 0 && !pending ? (
              <Button
                type="button"
                variant="ghost"
                disabled={reloading}
                onClick={() => {
                  setDraft(documentSettingsDraft(saved))
                  setServerErrors({})
                  setComparing(false)
                  setNotice("")
                }}
              >
                Discard changes
              </Button>
            ) : null}
            <span className="text-sm text-muted-foreground" aria-live="polite">
              {changes === 0
                ? "No unsaved changes."
                : `${changes} unsaved ${changes === 1 ? "change" : "changes"}.`}
            </span>
          </div>
        ) : null}
      </form>
    </section>
  )
}

/**
 * A collapsible Invoices & quotes group. Collapsed by default; it expands
 * automatically while it holds an unsaved change or a validation error, so
 * nothing needing attention stays hidden.
 */
function DocumentGroup({
  title,
  changed,
  hasError,
  children,
}: {
  title: string
  changed: boolean
  hasError: boolean
  children: ReactNode
}) {
  const [manualOpen, setManualOpen] = useState(false)
  return (
    <RecordPanel padding="default">
      <Collapsible
        open={changed || hasError || manualOpen}
        onOpenChange={setManualOpen}
      >
        <CollapsibleTrigger className="flex w-full items-center justify-between">
          <span className="text-sm font-medium">{title}</span>
          <HugeiconsIcon
            icon={ArrowDown01Icon}
            aria-hidden="true"
            className="size-4 shrink-0"
          />
        </CollapsibleTrigger>
        <CollapsibleContent>
          <div className="flex min-w-0 flex-col gap-4 pt-4">{children}</div>
        </CollapsibleContent>
      </Collapsible>
    </RecordPanel>
  )
}

function SavedValue({ show, value }: { show: boolean; value: string }) {
  if (!show) return null
  return (
    <FieldDescription className="break-words whitespace-pre-line" dir="auto">
      Currently saved: {value.trim() || "Not set"}
    </FieldDescription>
  )
}

function PrefixField({
  field,
  label,
  kind,
  draft,
  savedValue,
  comparing,
  error,
  disabled,
  onChange,
}: {
  field: "invoice_number_prefix" | "quote_number_prefix"
  label: string
  kind: "invoice" | "quote"
  draft: DocumentSettingsDraft
  savedValue: string
  comparing: boolean
  error: string | undefined
  disabled: boolean
  onChange: (value: string) => void
}) {
  const id = `documents-${field}`
  const value = draft[field]
  return (
    <Field data-invalid={Boolean(error) || undefined}>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      <Input
        id={id}
        name={field}
        value={value}
        disabled={disabled}
        autoComplete="off"
        spellCheck={false}
        dir="ltr"
        maxLength={NUMBER_PREFIX_MAX_LENGTH + 1}
        placeholder={kind === "invoice" ? "KW-SI" : "QT"}
        aria-invalid={Boolean(error) || undefined}
        aria-describedby={`${id}-example`}
        onChange={(event) => onChange(event.target.value.toUpperCase())}
      />
      <FieldDescription id={`${id}-example`}>
        {kind === "invoice" ? "New invoices" : "New quotes"} look like{" "}
        <bdi className="font-medium text-foreground tabular-nums">
          {exampleDocumentNumber(kind, error ? "" : value)}
        </bdi>{" "}
        (example; the sequence continues from the last number).
        {value.trim() ? "" : " Blank keeps the standard prefix."}
      </FieldDescription>
      <SavedValue
        show={comparing && value.trim() !== savedValue}
        value={savedValue}
      />
      <FieldError>{error}</FieldError>
    </Field>
  )
}

/**
 * Logo upload, preview, replace and remove. Each action is its own versioned
 * request, separate from the text form.
 */
function LogoPanel({
  saved,
  canEdit,
  onSaved,
  onConflict,
}: {
  saved: ShopSettings
  canEdit: boolean
  onSaved: (result: ShopSettings) => void
  onConflict: (error: unknown) => void
}) {
  const businessAction = useBusinessAction()
  const inputId = useId()
  const fileInput = useRef<HTMLInputElement>(null)
  const [chosen, setChosen] = useState<{
    file: File
    previewUrl: string
  } | null>(null)
  const [fileError, setFileError] = useState<string | null>(null)
  const [error, setError] = useState<unknown>(null)
  const [pending, setPending] = useState<"upload" | "remove" | null>(null)
  const [confirmRemove, setConfirmRemove] = useState(false)
  const logo = saved.logo ?? null
  const version = saved.configuration_version

  // A chosen-but-not-uploaded logo is unsaved work: report it until upload,
  // Cancel, or unmount clears the choice.
  useReportSettingsDirty("documents-logo", canEdit && chosen !== null)

  useEffect(
    () => () => {
      if (chosen) URL.revokeObjectURL(chosen.previewUrl)
    },
    [chosen]
  )

  function clearChoice() {
    setChosen(null)
    setFileError(null)
    if (fileInput.current) fileInput.current.value = ""
  }

  function choose(file: File | undefined) {
    setError(null)
    setChosen(null)
    if (!file) {
      setFileError(null)
      return
    }
    const problem = logoFileError(file)
    if (problem) {
      setFileError(problem)
      if (fileInput.current) fileInput.current.value = ""
      return
    }
    setFileError(null)
    setChosen({ file, previewUrl: URL.createObjectURL(file) })
  }

  async function upload() {
    if (!chosen || version === undefined || pending) return
    setPending("upload")
    setError(null)
    try {
      const logoBase64 = await fileToBase64(chosen.file)
      const result = await businessAction(() =>
        uploadBusinessLogo({
          expected_version: version,
          logo_base64: logoBase64,
          logo_mime: chosen.file.type as LogoMime,
        })
      )
      onSaved(result)
      clearChoice()
      toast.success(logo ? "Logo replaced" : "Logo uploaded")
    } catch (failure) {
      if (isVersionConflict(failure)) onConflict(failure)
      else setError(failure)
    } finally {
      setPending(null)
    }
  }

  async function remove() {
    if (version === undefined || pending) return
    setPending("remove")
    setError(null)
    try {
      const result = await businessAction(() => removeBusinessLogo(version))
      onSaved(result)
      setConfirmRemove(false)
      toast.success("Logo removed")
    } catch (failure) {
      setConfirmRemove(false)
      if (isVersionConflict(failure)) onConflict(failure)
      else setError(failure)
    } finally {
      setPending(null)
    }
  }

  return (
    <RecordPanel padding="default">
      <FieldSet density="form">
        <FieldLegend>Logo</FieldLegend>
        <FieldDescription>
          Appears on new invoices and quotes, their PDFs and the customer quote
          page. Invoices and quotes already saved or sent keep their original
          logo.
        </FieldDescription>
        <div className="flex min-w-0 flex-col gap-4 @lg/settings:flex-row @lg/settings:items-start">
          <LogoPreview
            label={chosen ? "New logo preview" : "Current logo"}
            src={
              chosen
                ? chosen.previewUrl
                : logo
                  ? `${businessLogoUrl()}?v=${encodeURIComponent(logo.sha256)}`
                  : null
            }
            facts={
              chosen
                ? `${chosen.file.name} · ${Math.ceil(chosen.file.size / 1024)} KB · not uploaded yet`
                : logo
                  ? [
                      logo.mime.replace("image/", "").toUpperCase(),
                      `${Math.ceil(logo.byte_size / 1024)} KB`,
                      logo.width && logo.height
                        ? `${logo.width} × ${logo.height} px`
                        : null,
                    ]
                      .filter(Boolean)
                      .join(" · ")
                  : "No logo. Documents show the shop name only."
            }
          />
          {canEdit ? (
            <div className="flex min-w-0 flex-1 flex-col gap-3">
              <Field data-invalid={Boolean(fileError) || undefined}>
                <FieldLabel htmlFor={inputId}>
                  {logo ? "Replace with another image" : "Choose an image"}
                </FieldLabel>
                {/* The native picker stays for its label and file events;
                    staff press the Upload-style button instead. */}
                <input
                  ref={fileInput}
                  id={inputId}
                  type="file"
                  className="sr-only"
                  tabIndex={-1}
                  accept={LOGO_TYPES.join(",")}
                  disabled={Boolean(pending)}
                  aria-invalid={Boolean(fileError) || undefined}
                  aria-describedby={`${inputId}-help`}
                  onChange={(event) => choose(event.target.files?.[0])}
                />
                <Button
                  type="button"
                  variant="outline"
                  className="self-start"
                  disabled={Boolean(pending)}
                  aria-describedby={`${inputId}-help`}
                  onClick={() => fileInput.current?.click()}
                >
                  <HugeiconsIcon icon={Upload01Icon} data-icon="inline-start" />
                  {chosen ? "Select another file" : "Select file"}
                </Button>
                <FieldDescription id={`${inputId}-help`}>
                  PNG, JPEG or WebP, up to 256 KB. SVG is not accepted. A wide
                  logo on a transparent or white background prints best.
                </FieldDescription>
                <FieldError>{fileError}</FieldError>
              </Field>
              <div className="flex flex-wrap gap-2">
                {chosen ? (
                  <>
                    <Button
                      type="button"
                      disabled={Boolean(pending)}
                      onClick={() => void upload()}
                    >
                      {pending === "upload" ? (
                        <Spinner data-icon="inline-start" />
                      ) : null}
                      {logo ? "Replace logo" : "Upload logo"}
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      disabled={Boolean(pending)}
                      onClick={clearChoice}
                    >
                      Cancel
                    </Button>
                  </>
                ) : null}
                {logo && !chosen ? (
                  <AlertDialog
                    open={confirmRemove}
                    onOpenChange={(open) => {
                      if (!pending) setConfirmRemove(open)
                    }}
                  >
                    <Button
                      type="button"
                      variant="outline"
                      disabled={Boolean(pending)}
                      onClick={() => setConfirmRemove(true)}
                    >
                      Remove logo
                    </Button>
                    <AlertDialogContent>
                      <AlertDialogHeader>
                        <AlertDialogTitle>Remove the logo?</AlertDialogTitle>
                        <AlertDialogDescription>
                          New invoices, quotes, their PDFs and the customer
                          quote page will show the shop name without a logo.
                          Invoices and quotes already saved or sent keep their
                          logo.
                        </AlertDialogDescription>
                      </AlertDialogHeader>
                      <AlertDialogFooter>
                        <AlertDialogCancel disabled={Boolean(pending)}>
                          Keep logo
                        </AlertDialogCancel>
                        <AlertDialogAction
                          variant="destructive"
                          disabled={Boolean(pending)}
                          onClick={() => void remove()}
                        >
                          {pending === "remove" ? (
                            <Spinner data-icon="inline-start" />
                          ) : null}
                          Remove logo
                        </AlertDialogAction>
                      </AlertDialogFooter>
                    </AlertDialogContent>
                  </AlertDialog>
                ) : null}
              </div>
              {error ? (
                <ErrorAlert error={error} title="The logo was not changed" />
              ) : null}
            </div>
          ) : null}
        </div>
      </FieldSet>
    </RecordPanel>
  )
}

function LogoPreview({
  label,
  src,
  facts,
}: {
  label: string
  src: string | null
  facts: string
}) {
  return (
    <figure className="flex min-w-0 flex-col gap-2 @lg/settings:w-56">
      <RecordPanel
        variant="muted"
        padding="default"
        className="flex h-28 items-center justify-center"
      >
        {src ? (
          <img
            src={src}
            alt={label}
            className="h-auto max-h-20 w-auto max-w-full object-contain"
          />
        ) : (
          <span className="text-sm text-muted-foreground">No logo</span>
        )}
      </RecordPanel>
      <figcaption className="text-xs break-words text-muted-foreground">
        <span className="font-medium text-foreground">{label}.</span> {facts}
      </figcaption>
    </figure>
  )
}
