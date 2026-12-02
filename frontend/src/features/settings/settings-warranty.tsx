import { useBusinessAction } from "@/lib/use-business-action"
import { Link } from "@tanstack/react-router"
import { useQueryClient } from "@tanstack/react-query"
import { useEffect, useRef, useState } from "react"
import { toast } from "@/lib/toast"

import {
  SettingsCharacterCount,
  SettingsGroup,
  SettingsRow,
  SettingsSaveBar,
} from "@/components/settings-rows"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { patchSettings } from "@/lib/api"
import { useT, type Translate } from "@/lib/i18n/i18n"
import { keys } from "@/lib/query-keys"
import { businessQueryKey } from "@/lib/session-runtime"
import type { ShopSettings } from "@/lib/types"

import { useReportSettingsDirty } from "./settings-dirty"
import { SectionHeader, SettingsPermissionNotice } from "./settings-chrome"
import { errorMessage, warrantyDaysError } from "./settings-model"

/**
 * The server's limit for the default terms. It counts UTF-8 bytes, so Arabic
 * text reaches it sooner than its character count suggests.
 */
const TERMS_LIMIT = 4000

const utf8 = new TextEncoder()

/** The model owns the duration rule; only its message is chosen here. */
function durationErrorText(value: string, t: Translate): string | undefined {
  const problem = warrantyDaysError(value)
  if (problem === undefined) return undefined
  return problem === "range"
    ? t("settings.warranty.durationRange")
    : t("settings.warranty.durationWhole")
}

/**
 * Settings › Warranty: the shop default duration and terms are rows saved
 * with the page save bar, which sends only the changed fields. No sheet
 * opens for these values. The header links to Warranties › Policies, where
 * per-product warranty terms live.
 */
export function WarrantySection({
  settings,
  canEdit,
}: {
  settings: ShopSettings
  canEdit: boolean
}) {
  const t = useT()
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
  const durationError = durationErrorText(days, t)
  const termsSize = utf8.encode(terms).length
  const termsError =
    termsSize > TERMS_LIMIT ? t("settings.warranty.termsTooLong") : undefined
  const daysDirty = days !== savedDays
  const termsDirty = terms !== savedTerms
  const dirty = daysDirty || termsDirty
  const changeCount = (daysDirty ? 1 : 0) + (termsDirty ? 1 : 0)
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
      // The save moved the configuration version; Shop profile must reload
      // it or its next save is refused as a conflict.
      queryClient.removeQueries({
        queryKey: businessQueryKey(["business", "configuration"]),
      })
      setSaved(true)
      toast.success(t("settings.warranty.savedToast"))
    } catch (error) {
      setRequestError(errorMessage(error))
    } finally {
      setPending(false)
    }
  }

  return (
    <section
      className="flex min-w-0 flex-col gap-6"
      aria-labelledby="warranty-heading"
    >
      <SectionHeader
        section="warranty"
        id="warranty-heading"
        title={t("settings.section.warranty")}
        primaryAction={{
          label: t("settings.warranty.policiesLink"),
          render: <Link to="/warranties" search={{ tab: "policies" }} />,
        }}
      />
      {!canEdit ? (
        <SettingsPermissionNotice>
          {t("settings.warranty.ownerOnly")}
        </SettingsPermissionNotice>
      ) : null}
      <SettingsGroup title={t("settings.warranty.defaultsGroup")}>
        <SettingsRow
          label={t("settings.warranty.daysLabel")}
          description={t("settings.warranty.daysHelp")}
          htmlFor="warranty-days"
          error={durationError}
          disabled={!canEdit}
        >
          {(control) => (
            <Input
              {...control}
              inputMode="numeric"
              value={days}
              disabled={!canEdit || pending}
              onChange={(event) => {
                setDays(event.target.value)
                setRequestError(null)
                setSaved(false)
              }}
              autoComplete="off"
            />
          )}
        </SettingsRow>
        <SettingsRow
          label={t("settings.warranty.termsLabel")}
          note={
            <SettingsCharacterCount count={termsSize} limit={TERMS_LIMIT} />
          }
          htmlFor="warranty-terms"
          error={termsError}
          control="wide"
          disabled={!canEdit}
        >
          {(control) => (
            <Textarea
              {...control}
              value={terms}
              disabled={!canEdit || pending}
              onChange={(event) => {
                setTerms(event.target.value)
                setRequestError(null)
                setSaved(false)
              }}
              className="min-h-36"
            />
          )}
        </SettingsRow>
      </SettingsGroup>
      {saved && !dirty ? (
        <p ref={receiptRef} role="status" tabIndex={-1} className="text-sm">
          {t("settings.warranty.savedReceipt")}
        </p>
      ) : null}
      {canEdit ? (
        <SettingsSaveBar
          count={changeCount}
          pending={pending}
          onSave={() => void save()}
          onDiscard={discard}
          saveLabel={t("settings.warranty.save")}
          saveDisabled={Boolean(durationError || termsError)}
          error={
            requestError
              ? t("settings.warranty.notSavedReason", { reason: requestError })
              : undefined
          }
        />
      ) : null}
    </section>
  )
}
