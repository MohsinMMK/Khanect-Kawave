import { useId, useRef, useState, type FormEvent, type ReactNode } from "react"
import { flushSync } from "react-dom"
import { useQueryClient } from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"
import { toast } from "@/lib/toast"

import {
  SettingsFieldPair,
  SettingsGroup,
  SettingsRow,
  SettingsSaveBar,
} from "@/components/settings-rows"
import { Button, buttonVariants } from "@/components/ui/button"
import { FieldDescription } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
  InputGroupText,
} from "@/components/ui/input-group"
import { Spinner } from "@/components/ui/spinner"
import { Textarea } from "@/components/ui/textarea"
import { patchSettings } from "@/lib/api"
import { ApiRequestError } from "@/lib/http"
import { useT, type MessageKey } from "@/lib/i18n/i18n"
import { keys } from "@/lib/query-keys"
import { settingsQueryOptions } from "@/lib/settings-query"
import type { ShopSettings } from "@/lib/types"
import { useBusinessAction } from "@/lib/use-business-action"

import { SectionHeader, SettingsPermissionNotice } from "./settings-chrome"
import { useReportSettingsDirty } from "./settings-dirty"
import { SHOP_NAME_MESSAGES, shopNameError } from "./settings-model"
import { ShopLogoRow } from "./shop-logo-card"
import { ShopMoneyGroup } from "./shop-money-group"

export type ProfileFieldKey =
  | "shop_name"
  | "business_address"
  | "business_phone"
  | "business_email"
  | "business_website"
  | "commercial_registration"
  | "tax_number"
export type ProfileFieldsPatch = Partial<Record<ProfileFieldKey, string>>

/**
 * How Shop profile saves. Legacy and managed shops differ only here; the
 * rows, their states and the layout are shared.
 */
export type ShopProfileSaver = {
  /**
   * One save of exactly these changed fields. Calling the returned function
   * again repeats the identical request (same body, same request key).
   */
  prepare: (changed: ProfileFieldsPatch) => () => Promise<ShopSettings>
  /** True when repeating an uncertain save is safe because the server replays it. */
  retriesUncertain: boolean
}

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const PROFILE_FIELDS: readonly ProfileFieldKey[] = [
  "shop_name",
  "business_address",
  "business_phone",
  "business_email",
  "business_website",
  "commercial_registration",
  "tax_number",
]

function profileValues(
  settings: ShopSettings
): Record<ProfileFieldKey, string> {
  return {
    shop_name: settings.shop_name,
    business_address: settings.business_address ?? "",
    business_phone: settings.business_phone ?? "",
    business_email: settings.business_email ?? "",
    business_website: settings.business_website ?? "",
    commercial_registration: settings.commercial_registration ?? "",
    tax_number: settings.tax_number ?? "",
  }
}

/** The website as the server keeps it: no scheme, no trailing slash. */
function bareWebsite(value: string): string {
  return value
    .trim()
    .replace(/^https?:\/\//i, "")
    .replace(/\/+$/, "")
}

function isUncertain(error: unknown): boolean {
  return (
    !(error instanceof ApiRequestError) ||
    error.status === 0 ||
    error.status >= 500
  )
}

/** The page title and description, shared by every Shop profile state. */
export function ShopProfileFrame({ children }: { children?: ReactNode }) {
  const t = useT()
  return (
    <section
      className="flex min-w-0 flex-col gap-6"
      aria-labelledby="shop-heading"
    >
      <SectionHeader
        section="shop"
        id="shop-heading"
        title={t("settings.section.shop")}
      />
      {children}
    </section>
  )
}

/**
 * Settings › Shop profile: the one home for what prints on every invoice,
 * quote and receipt, laid out after the Settings reference's Workspace page:
 * the logo row, then label-only fields. The logo acts at once; the other
 * fields save together through the page's save bar, which sends only the
 * changed fields. The document preview lives in Invoices & quotes.
 */
export function ShopProfile({
  saved,
  canEdit,
  saver,
  onLogoSaved,
  reload,
}: {
  saved: ShopSettings
  canEdit: boolean
  saver: ShopProfileSaver
  onLogoSaved: (result: ShopSettings) => void
  /** Loads the latest saved settings into `saved` after a version conflict. */
  reload: () => Promise<unknown>
}) {
  const t = useT()
  const formId = useId()
  const baseId = useId()
  const savedValues = profileValues(saved)
  const [draft, setDraft] = useState(() => profileValues(saved))
  // The saved values the draft was compared with. When newer ones arrive (a
  // reload after a conflict, from either the rows or the logo), untouched
  // fields take them, so saving again never reverts someone else's change.
  const [base, setBase] = useState(savedValues)
  if (PROFILE_FIELDS.some((key) => base[key] !== savedValues[key])) {
    setBase(savedValues)
    setDraft((current) => {
      const next = { ...current }
      for (const key of PROFILE_FIELDS)
        if (current[key] === base[key]) next[key] = savedValues[key]
      return next
    })
  }
  const [submitErrors, setSubmitErrors] = useState<Record<string, string>>({})
  const [error, setError] = useState<unknown>(null)
  const [conflict, setConflict] = useState(false)
  const [retained, setRetained] = useState<{
    attempt: () => Promise<ShopSettings>
    count: number
  } | null>(null)
  const [notice, setNotice] = useState<"" | "saved" | "reloaded">("")
  const [pending, setPending] = useState(false)
  const [reloading, setReloading] = useState(false)
  const formRef = useRef<HTMLFormElement>(null)
  const noticeRef = useRef<HTMLParagraphElement>(null)

  const changed = PROFILE_FIELDS.filter(
    (key) => draft[key] !== savedValues[key]
  )
  // A retained uncertain save is unsaved work even when a reload made the
  // draft match the saved values, so it keeps the bar and the leave guard.
  const count = canEdit ? (retained?.count ?? changed.length) : 0
  useReportSettingsDirty("shop-profile", count > 0)

  // The model owns the name rule; only its message is chosen here.
  const nameProblem = shopNameError(draft.shop_name)
  const nameError = nameProblem ? t(SHOP_NAME_MESSAGES[nameProblem]) : undefined
  const errors: Record<string, string | undefined> = {
    ...submitErrors,
    ...(nameError ? { shop_name: nameError } : {}),
  }

  function change(key: ProfileFieldKey, value: string) {
    setDraft((current) => ({ ...current, [key]: value }))
    setSubmitErrors((current) => ({ ...current, [key]: "" }))
    setNotice("")
    if (!conflict && !retained) setError(null)
  }

  function discard() {
    setDraft(profileValues(saved))
    setSubmitErrors({})
    setRetained(null)
    setNotice("")
    if (!conflict) setError(null)
  }

  function announce(next: "saved" | "reloaded") {
    flushSync(() => setNotice(next))
    noticeRef.current?.focus()
  }

  /** Validates and builds a new save, or returns null when there is none. */
  function nextAttempt(): {
    attempt: () => Promise<ShopSettings>
    count: number
  } | null {
    const next: Record<string, string> = {}
    const email = draft.business_email.trim()
    if (email && !EMAIL_PATTERN.test(email))
      next.business_email = t("settings.shop.contact.emailInvalid")
    if (/\s/.test(bareWebsite(draft.business_website)))
      next.business_website = t("settings.shop.registration.websiteInvalid")
    setSubmitErrors(next)
    const first = nameError ? "shop_name" : Object.keys(next)[0]
    if (first) {
      formRef.current?.querySelector<HTMLElement>(`[name="${first}"]`)?.focus()
      return null
    }
    const patch: ProfileFieldsPatch = {}
    for (const key of changed)
      patch[key] =
        key === "business_website"
          ? bareWebsite(draft[key])
          : key === "business_address" || key === "business_phone"
            ? draft[key]
            : draft[key].trim()
    if (changed.length === 0) return null
    return { attempt: saver.prepare(patch), count: changed.length }
  }

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (!canEdit || pending || conflict || reloading) return
    // An uncertain save repeats its exact request before any validation or
    // change detection, even when a reload made the draft match.
    const next = retained ?? nextAttempt()
    if (!next) return
    setPending(true)
    setError(null)
    setNotice("")
    try {
      const result = await next.attempt()
      setDraft(profileValues(result))
      setRetained(null)
      setSubmitErrors({})
      announce("saved")
      toast.success(t("settings.shop.savedToast"))
    } catch (failure) {
      setError(failure)
      if (failure instanceof ApiRequestError && failure.status === 409) {
        setConflict(true)
        setRetained(null)
      } else if (saver.retriesUncertain && isUncertain(failure)) {
        setRetained(next)
      }
      if (failure instanceof ApiRequestError)
        setSubmitErrors({ ...failure.fieldErrors })
    } finally {
      setPending(false)
    }
  }

  async function reloadLatest() {
    setReloading(true)
    try {
      await reload()
      setConflict(false)
      setError(null)
      announce("reloaded")
    } catch (failure) {
      setError(failure)
    } finally {
      setReloading(false)
    }
  }

  const frozen = !canEdit || pending || reloading || retained !== null

  function savedHint(key: ProfileFieldKey) {
    if (notice !== "reloaded" || draft[key] === savedValues[key]) return null
    return (
      <FieldDescription className="break-words whitespace-pre-line" dir="auto">
        {t("settings.shop.currentlySaved", {
          value: savedValues[key] || t("settings.shop.notProvided"),
        })}
      </FieldDescription>
    )
  }

  function contactRow(
    key: Exclude<ProfileFieldKey, "shop_name">,
    label: MessageKey,
    type: "textarea" | "tel" | "email",
    maxLength: number
  ) {
    return (
      <SettingsRow
        label={t(label)}
        htmlFor={`${baseId}-${key}`}
        error={errors[key]}
      >
        {(control) => (
          <>
            {type === "textarea" ? (
              <Textarea
                {...control}
                name={key}
                value={draft[key]}
                disabled={frozen}
                maxLength={maxLength}
                dir="auto"
                onChange={(event) => change(key, event.target.value)}
              />
            ) : (
              <Input
                {...control}
                name={key}
                type={type}
                value={draft[key]}
                disabled={frozen}
                maxLength={maxLength}
                autoComplete="off"
                // Phone numbers and emails read left to right in either language.
                dir="ltr"
                onChange={(event) => change(key, event.target.value)}
              />
            )}
            {savedHint(key)}
          </>
        )}
      </SettingsRow>
    )
  }

  function registrationRow(
    key: "commercial_registration" | "tax_number",
    label: MessageKey
  ) {
    return (
      <SettingsRow
        label={t(label)}
        htmlFor={`${baseId}-${key}`}
        error={errors[key]}
      >
        {(control) => (
          <>
            <Input
              {...control}
              name={key}
              value={draft[key]}
              disabled={frozen}
              maxLength={40}
              autoComplete="off"
              dir="ltr"
              onChange={(event) => change(key, event.target.value)}
            />
            {savedHint(key)}
          </>
        )}
      </SettingsRow>
    )
  }

  const saveError = conflict ? (
    <>
      {t("settings.shop.conflictRecovery")}{" "}
      <Button
        type="button"
        variant="outline"
        disabled={reloading}
        onClick={() => void reloadLatest()}
      >
        {reloading ? <Spinner data-icon="inline-start" /> : null}
        {t("settings.shop.loadLatest")}
      </Button>
    </>
  ) : error ? (
    [
      `${t("settings.shop.notSaved")}.`,
      retained
        ? t("settings.shop.uncertainOutcome")
        : error instanceof Error
          ? error.message
          : "",
    ]
      .filter(Boolean)
      .join(" ")
  ) : undefined

  return (
    <ShopProfileFrame>
      {!canEdit ? (
        <SettingsPermissionNotice>
          {t("settings.shop.ownerOnly")}
        </SettingsPermissionNotice>
      ) : null}
      <form
        ref={formRef}
        id={formId}
        noValidate
        aria-label={t("settings.shop.formLabel")}
        onSubmit={(event) => void submit(event)}
        className="flex min-w-0 flex-col gap-6"
      >
        <SettingsGroup title={t("settings.shop.identity.legend")}>
          <ShopLogoRow
            settings={saved}
            canEdit={canEdit}
            onSaved={onLogoSaved}
            onReload={reload}
          />
          <SettingsRow
            label={t("settings.shop.name.title")}
            htmlFor={`${baseId}-shop_name`}
            error={errors.shop_name}
          >
            {(control) => (
              <>
                <Input
                  {...control}
                  name="shop_name"
                  value={draft.shop_name}
                  disabled={frozen}
                  autoComplete="off"
                  dir="auto"
                  onChange={(event) => change("shop_name", event.target.value)}
                />
                {savedHint("shop_name")}
              </>
            )}
          </SettingsRow>
          <SettingsFieldPair>
            {contactRow(
              "business_email",
              "settings.shop.contact.email",
              "email",
              254
            )}
            {contactRow(
              "business_phone",
              "settings.shop.contact.phone",
              "tel",
              80
            )}
          </SettingsFieldPair>
          {contactRow(
            "business_address",
            "settings.shop.contact.address",
            "textarea",
            2000
          )}
        </SettingsGroup>
        <SettingsGroup
          title={t("settings.shop.registration.title")}
          note={t("settings.shop.registration.note")}
        >
          <SettingsRow
            label={t("settings.shop.registration.website")}
            htmlFor={`${baseId}-business_website`}
            error={errors.business_website}
          >
            {(control) => (
              <>
                <InputGroup>
                  <InputGroupAddon>
                    <InputGroupText>https://</InputGroupText>
                  </InputGroupAddon>
                  <InputGroupInput
                    {...control}
                    name="business_website"
                    value={draft.business_website}
                    disabled={frozen}
                    maxLength={260}
                    inputMode="url"
                    autoComplete="off"
                    placeholder="shop.qa"
                    dir="ltr"
                    // The addon already shows the scheme, so a pasted one goes.
                    onChange={(event) =>
                      change(
                        "business_website",
                        event.target.value.replace(/^\s*https?:\/\//i, "")
                      )
                    }
                  />
                </InputGroup>
                {savedHint("business_website")}
              </>
            )}
          </SettingsRow>
          <SettingsFieldPair>
            {registrationRow(
              "commercial_registration",
              "settings.shop.registration.cr"
            )}
            {registrationRow("tax_number", "settings.shop.registration.tax")}
          </SettingsFieldPair>
        </SettingsGroup>
        <ShopMoneyGroup settings={saved} />
      </form>
      <p
        ref={noticeRef}
        role="status"
        tabIndex={-1}
        className={notice ? "text-sm" : "sr-only"}
      >
        {notice === "saved"
          ? t("settings.shop.savedReceipt")
          : notice === "reloaded"
            ? t("settings.shop.reloadedNotice")
            : ""}
      </p>
      <Link
        to="/settings/$section"
        params={{ section: "documents" }}
        className={buttonVariants({
          variant: "link",
          size: "text-link",
          className: "self-start",
        })}
      >
        {t("settings.shop.preview.fullLink")}
      </Link>
      {canEdit ? (
        <SettingsSaveBar
          count={count}
          pending={pending}
          form={formId}
          onDiscard={discard}
          saveLabel={retained ? t("settings.shop.tryAgain") : undefined}
          saveDisabled={conflict || reloading}
          error={saveError}
        />
      ) : null}
    </ShopProfileFrame>
  )
}

/**
 * Legacy (non-managed) shops: the same Shop profile, saved through
 * `PATCH /api/settings`. Owners edit; other roles see it read-only.
 */
export function ShopSection({
  settings,
  canEdit,
}: {
  settings: ShopSettings
  canEdit: boolean
}) {
  const client = useQueryClient()
  const businessAction = useBusinessAction()
  // Local baseline: only our own results or an explicit reload replace it,
  // so a normalized server value leaves the rows clean right away.
  const [saved, setSaved] = useState(settings)

  function publish(result: ShopSettings) {
    setSaved(result)
    client.setQueryData(keys.settings, result)
    void client.invalidateQueries({ queryKey: keys.settings })
  }

  const saver: ShopProfileSaver = {
    // These saves carry no request key, so an uncertain one is not retried
    // as the same request; Save stays available instead.
    retriesUncertain: false,
    prepare: (changed) => async () => {
      const result = await businessAction(() => patchSettings(changed))
      publish(result)
      return result
    },
  }

  return (
    <ShopProfile
      saved={saved}
      canEdit={canEdit}
      saver={saver}
      onLogoSaved={publish}
      reload={async () => {
        const latest = await client.fetchQuery({
          ...settingsQueryOptions(),
          staleTime: 0,
        })
        setSaved(latest)
      }}
    />
  )
}
