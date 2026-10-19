import { useBusinessAction } from "@/lib/use-business-action"
import { Link } from "@tanstack/react-router"
import { useQueryClient } from "@tanstack/react-query"
import { useEffect, useRef, useState } from "react"
import { toast } from "sonner"

import {
  SettingsGroup,
  SettingsRow,
  SettingsSaveBar,
} from "@/components/settings-rows"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { patchSettings } from "@/lib/api"
import { useT, type Translate } from "@/lib/i18n/i18n"
import { keys } from "@/lib/query-keys"
import type { ShopSettings } from "@/lib/types"

import { useReportSettingsDirty } from "./settings-dirty"
import { SectionHeader, SettingsPermissionNotice } from "./settings-chrome"
import {
  errorMessage,
  MAX_WARRANTY_DAYS,
  warrantyDaysError,
} from "./settings-model"

/** The model owns the duration rule; only its message is chosen here. */
function durationErrorText(value: string, t: Translate): string | undefined {
  if (warrantyDaysError(value) === undefined) return undefined
  return /^\d+$/.test(value.trim())
    ? t("settings.warranty.durationRange", {
        max: MAX_WARRANTY_DAYS.toLocaleString(),
      })
    : t("settings.warranty.durationWhole")
}

/**
 * Settings › Warranty: the shop default duration and terms are rows saved
 * with the page save bar, which sends only the changed fields. No sheet
 * opens for these values. Per-device warranty policies live under
 * Warranties › Policies and link back here.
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
  const termsError =
    terms.length > 4000 ? t("settings.warranty.termsTooLong") : undefined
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
        description={t("settings.warranty.description")}
      />
      {!canEdit ? (
        <SettingsPermissionNotice>
          {t("settings.warranty.ownerOnly")}
        </SettingsPermissionNotice>
      ) : null}
      <SettingsGroup
        title={t("settings.warranty.defaultsGroup")}
        note={
          <>
            {t("settings.warranty.policiesBefore")}{" "}
            <Link
              to="/warranties"
              search={{ tab: "policies" }}
              className="font-medium text-primary underline-offset-4 hover:underline focus-visible:underline"
            >
              {t("settings.warranty.policiesLink")}
            </Link>
            {t("settings.warranty.policiesAfter")}
          </>
        }
      >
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
          note={t("settings.warranty.termsCount", {
            count: terms.length.toLocaleString(),
          })}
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
