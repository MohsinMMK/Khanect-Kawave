import {
  useId,
  useMemo,
  useRef,
  useState,
  type FocusEvent,
  type FormEvent,
  type ReactNode,
} from "react"
import { flushSync } from "react-dom"
import { useQueryClient } from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"
import { toast } from "sonner"

import { settingsRegionOf } from "@/components/settings-region"
import {
  SettingsGroup,
  SettingsRow,
  SettingsSaveBar,
} from "@/components/settings-rows"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Button, buttonVariants } from "@/components/ui/button"
import { FieldDescription } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Spinner } from "@/components/ui/spinner"
import { Switch } from "@/components/ui/switch"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Textarea } from "@/components/ui/textarea"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import { useElementWidth } from "@/hooks/use-element-width"
import { useMinWidth } from "@/hooks/use-min-width"
import { fetchSettings, patchDocumentSettings } from "@/lib/api"
import { ApiRequestError } from "@/lib/http"
import { useT, type MessageKey } from "@/lib/i18n/i18n"
import { keys } from "@/lib/query-keys"
import { businessQueryKey } from "@/lib/session-runtime"
import { characterCount } from "@/lib/profile-api"
import type { ShopSettings } from "@/lib/types"
import { useBusinessAction } from "@/lib/use-business-action"

import {
  DOCUMENT_TEXT_LIMITS,
  documentSettingsDraft,
  documentSettingsErrors,
  documentSettingsPatch,
  exampleDocumentNumber,
  NUMBER_PREFIX_MAX_LENGTH,
  patchFieldCount,
  QUOTE_VALIDITY_MAX_DAYS,
  rebaseDocumentSettingsDraft,
  type DocumentPaperDefault,
  type DocumentSettingsDraft,
  type DocumentSettingsErrors,
  type DocumentTemplateDefault,
  type DocumentTextField,
} from "./document-settings-model"
import {
  DocumentSettingsPreview,
  type PreviewDocumentKind,
} from "./document-settings-preview"
import { sampleDocumentSource } from "./sample-documents"
import { SectionHeader, SettingsPermissionNotice } from "./settings-chrome"
import { useReportSettingsDirty } from "./settings-dirty"

const TEMPLATE_LABELS = {
  simple: "settings.documents.look.simple",
  detailed: "settings.documents.look.detailed",
} as const satisfies Record<DocumentTemplateDefault, MessageKey>
const PAPER_LABELS = {
  a4: "settings.documents.paper.a4",
  a5: "settings.documents.paper.a5",
  thermal: "settings.documents.paper.thermal",
} as const satisfies Record<DocumentPaperDefault, MessageKey>

/**
 * What each row's `highlight` outlines on the example paper, and which
 * document shows it (the preview switches to that document while the
 * settings and preview sit side by side).
 */
const REGIONS: Record<
  string,
  { highlight: string; kind?: PreviewDocumentKind }
> = {
  "quote-validity": { highlight: "dates", kind: "quote" },
  "quote-terms": { highlight: "details", kind: "quote" },
  "invoice-notes": { highlight: "details", kind: "invoice" },
  payment: { highlight: "payment" },
  footer: { highlight: "footer" },
  "return-policy": { highlight: "return-policy" },
  "reference-notes": { highlight: "details", kind: "invoice" },
  "invoice-number": { highlight: "document-number", kind: "invoice" },
  "quote-number": { highlight: "document-number", kind: "quote" },
}

/** From this page width the settings and the preview sit side by side. */
const SIDE_BY_SIDE_MIN_WIDTH = 896

function isVersionConflict(error: unknown): boolean {
  return error instanceof ApiRequestError && error.status === 409
}

/** No response, or a server failure: the save may or may not have landed. */
function isUncertain(error: unknown): boolean {
  return (
    !(error instanceof ApiRequestError) ||
    error.status === 0 ||
    error.status >= 500
  )
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : ""
}

/**
 * Settings › Invoices & quotes: look, quote and invoice defaults,
 * payment details, receipt text and numbering for new documents (the logo,
 * name and contact details live in Shop profile), beside a live example of
 * the real invoice and quote papers. Owners and accountants edit with
 * the settings `configuration_version` (compare-and-set) through one save
 * bar; other roles see the saved values. Issued documents keep what they
 * froze at issue.
 */
export function DocumentSettingsSection({
  settings,
  canEdit,
}: {
  settings: ShopSettings
  canEdit: boolean
}) {
  const t = useT()
  const client = useQueryClient()
  const businessAction = useBusinessAction()
  const formId = useId()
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
  const [region, setRegion] = useState<string | null>(null)
  const [previewKind, setPreviewKind] = useState<PreviewDocumentKind>("invoice")
  const [tab, setTab] = useState<"settings" | "preview">("settings")
  const [page, setPage] = useState<HTMLElement | null>(null)
  const formRef = useRef<HTMLFormElement>(null)
  const noticeRef = useRef<HTMLParagraphElement>(null)

  const pageWidth = useElementWidth(page)
  const wideViewport = useMinWidth(1280)
  const sideBySide =
    pageWidth === null ? wideViewport : pageWidth >= SIDE_BY_SIDE_MIN_WIDTH

  const version = saved.configuration_version
  // Local checks first; a server field error shows until that field changes.
  const errors: DocumentSettingsErrors = {
    ...documentSettingsErrors(draft, t),
    ...Object.fromEntries(
      Object.entries(serverErrors).filter(([, message]) => message)
    ),
  }
  const hasErrors = Object.values(errors).some(Boolean)
  const patch =
    version === undefined ? null : documentSettingsPatch(draft, saved, version)
  const changes = canEdit && patch ? patchFieldCount(patch) : 0
  const savedDraft = documentSettingsDraft(saved)
  useReportSettingsDirty("documents", changes > 0)

  const source = useMemo(
    () => sampleDocumentSource(saved, { documents: draft }),
    [saved, draft]
  )

  function update<K extends keyof DocumentSettingsDraft>(
    field: K,
    value: DocumentSettingsDraft[K]
  ) {
    setDraft((current) => ({ ...current, [field]: value }))
    setServerErrors((current) => ({ ...current, [field]: undefined }))
    setNotice("")
    if (!conflict) setRequestError(null)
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

  /** Shows a page message and moves focus to it (the save bar may close). */
  function announce(message: string) {
    flushSync(() => setNotice(message))
    noticeRef.current?.focus()
  }

  async function reloadLatest() {
    setReloading(true)
    try {
      const latest = await client.fetchQuery({
        queryKey: keys.settings,
        queryFn: fetchSettings,
        staleTime: 0,
      })
      // Untouched fields take the latest values; only real edits are kept.
      const base = documentSettingsDraft(saved)
      setDraft((current) =>
        rebaseDocumentSettingsDraft(
          current,
          base,
          documentSettingsDraft(latest)
        )
      )
      setSaved(latest)
      setConflict(false)
      setRequestError(null)
      setComparing(true)
      announce(t("settings.documents.latestLoaded"))
    } catch (error) {
      setRequestError(error)
    } finally {
      setReloading(false)
    }
  }

  function focusFirstError() {
    const first = Object.entries(errors).find(([, value]) => value)?.[0]
    if (!first) return
    if (tab !== "settings") flushSync(() => setTab("settings"))
    formRef.current?.querySelector<HTMLElement>(`[name="${first}"]`)?.focus()
  }

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (!canEdit || pending || reloading || conflict || !patch) return
    if (hasErrors) {
      focusFirstError()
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
      announce(t("settings.documents.savedNotice"))
      toast.success(t("settings.documents.savedToast"))
    } catch (error) {
      setRequestError(error)
      if (isVersionConflict(error)) setConflict(true)
      else if (error instanceof ApiRequestError)
        setServerErrors(error.fieldErrors as DocumentSettingsErrors)
    } finally {
      setPending(false)
    }
  }

  function discard() {
    setDraft(documentSettingsDraft(saved))
    setServerErrors({})
    setComparing(false)
    setNotice("")
    if (!conflict) setRequestError(null)
  }

  /** Outlines the paper region of the focused row. */
  function followFocus(event: FocusEvent) {
    const next = settingsRegionOf(event.target)
    setRegion(next)
    const kind = next ? REGIONS[next]?.kind : undefined
    if (kind && sideBySide) setPreviewKind(kind)
  }

  function leaveFocus(event: FocusEvent<HTMLElement>) {
    if (!event.currentTarget.contains(event.relatedTarget as Node | null))
      setRegion(null)
  }

  const frozen = !canEdit || pending || reloading

  const saveError = conflict ? (
    <>
      {t("settings.documents.conflictRecovery")}{" "}
      <Button
        type="button"
        variant="outline"
        disabled={reloading}
        onClick={() => void reloadLatest()}
      >
        {reloading ? <Spinner data-icon="inline-start" /> : null}
        {t("settings.documents.loadLatest")}
      </Button>
    </>
  ) : requestError ? (
    [
      `${t("settings.documents.notSavedTitle")}.`,
      isUncertain(requestError)
        ? t("settings.documents.uncertain")
        : errorText(requestError),
    ]
      .filter(Boolean)
      .join(" ")
  ) : undefined

  const saveBar = canEdit ? (
    <SettingsSaveBar
      count={changes}
      pending={pending}
      form={formId}
      onDiscard={discard}
      saveDisabled={conflict || reloading || !patch}
      error={saveError}
    />
  ) : null

  function textRow(
    field: DocumentTextField,
    label: MessageKey,
    description: MessageKey,
    highlight: string
  ) {
    const limit = DOCUMENT_TEXT_LIMITS[field]
    return (
      <SettingsRow
        label={t(label)}
        htmlFor={`documents-${field}`}
        control="wide"
        highlight={highlight}
        error={errors[field]}
        description={t(description)}
        note={t("settings.documents.characterCount", {
          count: characterCount(draft[field].trim()).toLocaleString(),
          limit: limit.toLocaleString(),
        })}
      >
        {(control) => (
          <>
            <Textarea
              {...control}
              name={field}
              value={draft[field]}
              dir="auto"
              disabled={frozen}
              onChange={(event) => update(field, event.target.value)}
            />
            <SavedValue
              show={
                comparing && draft[field].trim() !== savedDraft[field].trim()
              }
              value={savedDraft[field]}
            />
          </>
        )}
      </SettingsRow>
    )
  }

  function prefixRow(kind: "invoice" | "quote") {
    const field =
      kind === "invoice" ? "invoice_number_prefix" : "quote_number_prefix"
    const value = draft[field]
    const error = errors[field]
    return (
      <SettingsRow
        label={t(
          kind === "invoice"
            ? "settings.documents.numbers.invoiceLabel"
            : "settings.documents.numbers.quoteLabel"
        )}
        htmlFor={`documents-${field}`}
        highlight={kind === "invoice" ? "invoice-number" : "quote-number"}
        error={error}
        note={
          <>
            {t(
              kind === "invoice"
                ? "settings.documents.numbers.invoiceExample"
                : "settings.documents.numbers.quoteExample"
            )}{" "}
            <bdi className="font-medium text-foreground tabular-nums">
              {exampleDocumentNumber(kind, error ? "" : value)}
            </bdi>{" "}
            {t("settings.documents.numbers.exampleNote")}
            {value.trim()
              ? ""
              : ` ${t("settings.documents.numbers.blankKeeps")}`}
          </>
        }
      >
        {(control) => (
          <>
            <Input
              {...control}
              name={field}
              value={value}
              disabled={frozen}
              autoComplete="off"
              spellCheck={false}
              dir="ltr"
              maxLength={NUMBER_PREFIX_MAX_LENGTH + 1}
              placeholder={kind === "invoice" ? "KW-SI" : "QT"}
              onChange={(event) =>
                update(field, event.target.value.toUpperCase())
              }
            />
            <SavedValue
              show={comparing && value.trim() !== savedDraft[field]}
              value={savedDraft[field]}
            />
          </>
        )}
      </SettingsRow>
    )
  }

  const form = (
    <form
      ref={formRef}
      id={formId}
      noValidate
      aria-label={t("settings.documents.formLabel")}
      onSubmit={(event) => void submit(event)}
      onFocusCapture={followFocus}
      onBlurCapture={leaveFocus}
      className="flex min-w-0 flex-col gap-6"
    >
      <SettingsGroup
        title={t("settings.documents.look.legend")}
        description={t("settings.documents.look.description")}
      >
        <SettingsRow
          label={t("settings.documents.look.styleLabel")}
          description={t("settings.documents.look.styleHelp")}
        >
          {(control) => (
            <ToggleGroup
              {...control}
              variant="outline"
              spacing={0}
              disabled={frozen}
              value={[draft.document_template_default]}
              onValueChange={(values) => {
                const next = values[0]
                if (next === "simple" || next === "detailed")
                  update("document_template_default", next)
              }}
            >
              {(["simple", "detailed"] as const).map((value) => (
                <ToggleGroupItem key={value} value={value}>
                  {t(TEMPLATE_LABELS[value])}
                </ToggleGroupItem>
              ))}
            </ToggleGroup>
          )}
        </SettingsRow>
        <SettingsRow
          label={t("settings.documents.look.paperLabel")}
          description={t("settings.documents.look.paperHelp")}
        >
          {(control) => (
            <ToggleGroup
              {...control}
              variant="outline"
              spacing={0}
              disabled={frozen}
              value={[draft.document_paper_default]}
              onValueChange={(values) => {
                const next = values[0]
                if (next === "a4" || next === "a5" || next === "thermal")
                  update("document_paper_default", next)
              }}
            >
              {(["a4", "a5", "thermal"] as const).map((value) => (
                <ToggleGroupItem key={value} value={value}>
                  {t(PAPER_LABELS[value])}
                </ToggleGroupItem>
              ))}
            </ToggleGroup>
          )}
        </SettingsRow>
      </SettingsGroup>

      <SettingsGroup title={t("settings.documents.quotes.legend")}>
        <SettingsRow
          label={t("settings.documents.quoteValidity.label")}
          htmlFor="documents-quote_validity_days"
          highlight="quote-validity"
          error={errors.quote_validity_days}
          description={t("settings.documents.quoteValidity.help", {
            max: QUOTE_VALIDITY_MAX_DAYS,
          })}
        >
          {(control) => (
            <>
              <Input
                {...control}
                name="quote_validity_days"
                inputMode="numeric"
                autoComplete="off"
                disabled={frozen}
                value={draft.quote_validity_days}
                onChange={(event) =>
                  update("quote_validity_days", event.target.value)
                }
              />
              <SavedValue
                show={
                  comparing &&
                  draft.quote_validity_days.trim() !==
                    savedDraft.quote_validity_days
                }
                value={savedDraft.quote_validity_days}
              />
            </>
          )}
        </SettingsRow>
        {textRow(
          "quote_default_terms",
          "settings.documents.quoteTerms.label",
          "settings.documents.quoteTerms.help",
          "quote-terms"
        )}
      </SettingsGroup>

      <SettingsGroup title={t("settings.documents.invoices.legend")}>
        {textRow(
          "invoice_default_notes",
          "settings.documents.invoiceNotes.label",
          "settings.documents.invoiceNotes.help",
          "invoice-notes"
        )}
      </SettingsGroup>

      <SettingsGroup title={t("settings.documents.payment.title")}>
        {textRow(
          "payment_details_text",
          "settings.documents.payment.label",
          "settings.documents.payment.help",
          "payment"
        )}
      </SettingsGroup>

      <SettingsGroup
        title={t("settings.documents.receipt.title")}
        description={t("settings.documents.receipt.description")}
      >
        {textRow(
          "receipt_footer_text",
          "settings.documents.footer.label",
          "settings.documents.footer.help",
          "footer"
        )}
        {textRow(
          "return_policy_text",
          "settings.documents.returnPolicy.label",
          "settings.documents.returnPolicy.help",
          "return-policy"
        )}
        <SettingsRow
          label={t("settings.documents.referenceNotes.label")}
          description={t("settings.documents.referenceNotes.help")}
          htmlFor="documents-receipt_shows_reference_notes"
          labelId="documents-receipt_shows_reference_notes-label"
          highlight="reference-notes"
          inline
        >
          {(control) => (
            <Switch
              {...control}
              aria-labelledby="documents-receipt_shows_reference_notes-label"
              name="receipt_shows_reference_notes"
              checked={draft.receipt_shows_reference_notes}
              disabled={frozen}
              onCheckedChange={(checked) =>
                update("receipt_shows_reference_notes", checked)
              }
            />
          )}
        </SettingsRow>
      </SettingsGroup>

      <SettingsGroup
        title={t("settings.documents.numbers.title")}
        description={t("settings.documents.numbers.description")}
      >
        {prefixRow("invoice")}
        {prefixRow("quote")}
      </SettingsGroup>
    </form>
  )

  // Outside the tabs, so it can take focus whichever tab is showing.
  const noticeLine = (
    <p
      ref={noticeRef}
      role="status"
      tabIndex={-1}
      className={notice ? "text-sm" : "sr-only"}
    >
      {notice}
    </p>
  )

  const preview = (
    <DocumentSettingsPreview
      source={source}
      defaults={{
        template: draft.document_template_default,
        paper: draft.document_paper_default,
      }}
      highlight={region ? (REGIONS[region]?.highlight ?? null) : null}
      kind={previewKind}
      onKindChange={setPreviewKind}
      scrollable={sideBySide}
      paperClassName={sideBySide ? "max-h-[calc(100dvh-14rem)]" : undefined}
    />
  )

  return (
    <section
      ref={setPage}
      className="flex min-w-0 flex-col gap-4"
      aria-labelledby="documents-heading"
    >
      <SectionHeader
        section="documents"
        id="documents-heading"
        title={t("settings.section.documents")}
        description={t("settings.documents.description")}
      />
      <p className="text-sm text-muted-foreground">
        {t("settings.documents.shopProfileBefore")}{" "}
        <Link
          to="/settings/$section"
          params={{ section: "shop" }}
          className={buttonVariants({ variant: "link", size: "text-link" })}
        >
          {t("settings.documents.shopProfileLink")}
        </Link>
        {t("settings.documents.shopProfileAfter")}
      </p>
      {!canEdit ? (
        <SettingsPermissionNotice>
          {t("settings.documents.permission")}
        </SettingsPermissionNotice>
      ) : null}
      {canEdit && version === undefined ? (
        <Alert variant="destructive">
          <AlertTitle>{t("settings.documents.loadFailedTitle")}</AlertTitle>
          <AlertDescription>
            {t("settings.documents.loadFailedDescription")}
          </AlertDescription>
        </Alert>
      ) : null}
      {sideBySide ? (
        <div
          data-layout="side-by-side"
          className="grid min-w-0 grid-cols-[minmax(0,36rem)_minmax(0,1fr)] items-start gap-6"
        >
          <div className="flex min-w-0 flex-col gap-6">
            {form}
            {noticeLine}
            {saveBar}
          </div>
          <aside
            aria-label={t("settings.documents.preview.paneLabel")}
            className="sticky top-4 min-w-0"
          >
            {preview}
          </aside>
        </div>
      ) : (
        <>
          <Tabs
            value={tab}
            onValueChange={(value) => {
              if (value === "settings" || value === "preview") setTab(value)
            }}
          >
            <TabsList aria-label={t("settings.documents.tabs.label")}>
              <TabsTrigger value="settings">
                {t("settings.documents.tabs.settings")}
              </TabsTrigger>
              <TabsTrigger value="preview">
                {t("settings.documents.tabs.preview")}
              </TabsTrigger>
            </TabsList>
            <TabsContent value="settings" keepMounted>
              {form}
            </TabsContent>
            <TabsContent value="preview">{preview}</TabsContent>
          </Tabs>
          {noticeLine}
          {saveBar}
        </>
      )}
    </section>
  )
}

function SavedValue({
  show,
  value,
}: {
  show: boolean
  value: string
}): ReactNode {
  const t = useT()
  if (!show) return null
  return (
    <FieldDescription className="break-words whitespace-pre-line" dir="auto">
      {t("settings.documents.currentlySaved", {
        value: value.trim() || t("settings.documents.notSet"),
      })}
    </FieldDescription>
  )
}
