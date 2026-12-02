import { useQueryClient } from "@tanstack/react-query"
import { useState } from "react"

import {
  SettingsGroup,
  SettingsRow,
  SettingsSaveBar,
} from "@/components/settings-rows"
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
  InputGroupText,
} from "@/components/ui/input-group"
import { Switch } from "@/components/ui/switch"
import { saveServiceCharge } from "@/lib/api"
import { useT, type Translate } from "@/lib/i18n/i18n"
import { keys } from "@/lib/query-keys"
import { businessQueryKey } from "@/lib/session-runtime"
import { toast } from "@/lib/toast"
import type { ShopSettings } from "@/lib/types"
import { useBusinessAction } from "@/lib/use-business-action"

import { useReportSettingsDirty } from "./settings-dirty"
import { errorMessage } from "./settings-model"

/** The server's limit (migration 0122). */
export const SERVICE_CHARGE_MAX_PERCENT = 50

/** Blank is off; otherwise a percent above 0 and at most 50, two places. */
function percentError(value: string, t: Translate): string | undefined {
  const text = value.trim()
  if (!text) return undefined
  if (!/^\d{1,2}(\.\d{1,2})?$/.test(text)) {
    return t("settings.serviceCharge.percentFormat")
  }
  const percent = Number(text)
  if (percent <= 0 || percent > SERVICE_CHARGE_MAX_PERCENT) {
    return t("settings.serviceCharge.percentRange")
  }
  return undefined
}

/** "12.50" reads as "12.5"; the server keeps two places. */
function percentText(value: string | null | undefined): string {
  if (!value) return ""
  return String(Number(value))
}

/**
 * Settings › Tables › Service charge (owner decision D4): a percent of the
 * items after discount that Sell adds to the bill, off when blank. Sales
 * keep the rate they were made with.
 */
export function ServiceChargeGroup({
  settings,
  canManage,
}: {
  settings: ShopSettings
  canManage: boolean
}) {
  const t = useT()
  const businessAction = useBusinessAction()
  const queryClient = useQueryClient()
  const [savedPercent, setSavedPercent] = useState(
    percentText(settings.service_charge_percent)
  )
  const [savedDineInOnly, setSavedDineInOnly] = useState(
    settings.service_charge_dine_in_only ?? true
  )
  const [percent, setPercent] = useState(savedPercent)
  const [dineInOnly, setDineInOnly] = useState(savedDineInOnly)
  const [pending, setPending] = useState(false)
  const [requestError, setRequestError] = useState<string | null>(null)
  const error = percentError(percent, t)
  const percentDirty = percent.trim() !== savedPercent
  const dineInDirty = dineInOnly !== savedDineInOnly
  const dirty = percentDirty || dineInDirty
  const changeCount = (percentDirty ? 1 : 0) + (dineInDirty ? 1 : 0)
  useReportSettingsDirty("service-charge", canManage && dirty)

  function discard() {
    setPercent(savedPercent)
    setDineInOnly(savedDineInOnly)
    setRequestError(null)
  }

  async function save() {
    if (!canManage || pending || !dirty || error) return
    setPending(true)
    setRequestError(null)
    try {
      const result = await businessAction(() =>
        saveServiceCharge({
          percent: percent.trim() || null,
          dine_in_only: dineInOnly,
        })
      )
      const canonical = percentText(result.service_charge_percent)
      const canonicalDineIn = result.service_charge_dine_in_only ?? true
      setSavedPercent(canonical)
      setPercent(canonical)
      setSavedDineInOnly(canonicalDineIn)
      setDineInOnly(canonicalDineIn)
      await queryClient.invalidateQueries({ queryKey: keys.settings })
      queryClient.removeQueries({
        queryKey: businessQueryKey(["business", "configuration"]),
      })
      toast.success(t("settings.serviceCharge.saved"))
    } catch (failure) {
      setRequestError(errorMessage(failure))
    } finally {
      setPending(false)
    }
  }

  const frozen = !canManage || pending
  return (
    <>
      <SettingsGroup title={t("settings.serviceCharge.title")}>
        <SettingsRow
          label={t("settings.serviceCharge.percent")}
          description={t("settings.serviceCharge.percentHelp")}
          htmlFor="service-charge-percent"
          error={error}
          disabled={!canManage}
        >
          {(control) => (
            <InputGroup>
              <InputGroupInput
                {...control}
                name="service_charge_percent"
                value={percent}
                disabled={frozen}
                inputMode="decimal"
                autoComplete="off"
                placeholder={t("settings.serviceCharge.off")}
                onChange={(event) => {
                  setPercent(event.target.value)
                  setRequestError(null)
                }}
              />
              <InputGroupAddon align="inline-end">
                <InputGroupText>%</InputGroupText>
              </InputGroupAddon>
            </InputGroup>
          )}
        </SettingsRow>
        <SettingsRow
          label={t("settings.serviceCharge.dineInOnly")}
          htmlFor="service-charge-dine-in-only"
          labelId="service-charge-dine-in-only-label"
          disabled={!canManage}
          inline
        >
          {(control) => (
            <Switch
              {...control}
              aria-labelledby="service-charge-dine-in-only-label"
              name="service_charge_dine_in_only"
              checked={dineInOnly}
              disabled={frozen}
              onCheckedChange={(checked) => {
                setDineInOnly(checked)
                setRequestError(null)
              }}
            />
          )}
        </SettingsRow>
      </SettingsGroup>
      {canManage ? (
        <SettingsSaveBar
          count={changeCount}
          pending={pending}
          onSave={() => void save()}
          onDiscard={discard}
          saveLabel={t("settings.serviceCharge.save")}
          saveDisabled={Boolean(error)}
          error={
            requestError
              ? t("settings.serviceCharge.notSaved", { reason: requestError })
              : undefined
          }
        />
      ) : null}
    </>
  )
}
