import { useBusinessAction } from "@/lib/use-business-action"
import { useQueryClient } from "@tanstack/react-query"
import { useEffect, useRef, useState } from "react"
import { toast } from "sonner"

import {
  SettingsGroup,
  SettingsRow,
  SettingsSaveBar,
} from "@/components/settings-rows"
import { Field, FieldLabel } from "@/components/ui/field"
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group"
import { Switch } from "@/components/ui/switch"
import { patchSettings } from "@/lib/api"
import { useT, type MessageKey } from "@/lib/i18n/i18n"
import { keys } from "@/lib/query-keys"
import type { RetailCapabilities, ShopSettings } from "@/lib/types"

import { useReportSettingsDirty } from "./settings-dirty"
import { SectionHeader, SettingsPermissionNotice } from "./settings-chrome"
import { capabilitiesError, errorMessage } from "./settings-model"

type Profile = ShopSettings["business_profile"]

const profileLabel: Record<Profile, MessageKey> = {
  electronics: "settings.capabilities.profile.electronics",
  general_retail: "settings.capabilities.profile.generalRetail",
}

const capabilityRows: Array<{
  key: keyof RetailCapabilities
  label: MessageKey
  description: MessageKey
}> = [
  {
    key: "device_identity",
    label: "settings.capabilities.deviceIdentity",
    description: "settings.capabilities.deviceIdentityHelp",
  },
  {
    key: "trade_ins",
    label: "settings.capabilities.tradeIns",
    description: "settings.capabilities.tradeInsHelp",
  },
  {
    key: "warranties",
    label: "settings.capabilities.warranties",
    description: "settings.capabilities.warrantiesHelp",
  },
  {
    key: "immediate_services",
    label: "settings.capabilities.services",
    description: "settings.capabilities.servicesHelp",
  },
  {
    key: "delivery",
    label: "settings.capabilities.delivery",
    description: "settings.capabilities.deliveryHelp",
  },
]

/** `capabilitiesError` returns English; these are its known messages. */
const validationMessageKeys: Record<string, MessageKey> = {
  "Electronics requires device identity tracking.":
    "settings.capabilities.electronicsNeedsIdentity",
  "Trade-ins and warranties require device identity tracking.":
    "settings.capabilities.needsIdentity",
}

/**
 * Settings › Features: the shop type and feature switches are rows saved
 * together with the page save bar. They do not apply instantly, because
 * choosing a shop type rewrites the switches and turning off device identity
 * clears trade-ins and warranties.
 */
export function CapabilitiesSection({
  settings,
  canEdit,
}: {
  settings: ShopSettings
  canEdit: boolean
}) {
  const businessAction = useBusinessAction()
  const t = useT()

  const [profile, setProfile] = useState<Profile>(settings.business_profile)
  const [capabilities, setCapabilities] = useState<RetailCapabilities>(
    settings.capabilities
  )
  // Newer saved values (another device, a refetch) replace an untouched
  // draft, so the save bar never offers to write back stale switches.
  const [seenProfile, setSeenProfile] = useState(settings.business_profile)
  const [seenCapabilities, setSeenCapabilities] = useState(
    settings.capabilities
  )
  if (
    seenProfile !== settings.business_profile ||
    seenCapabilities !== settings.capabilities
  ) {
    const untouched =
      profile === seenProfile &&
      capabilityRows.every(
        (capability) =>
          capabilities[capability.key] === seenCapabilities[capability.key]
      )
    setSeenProfile(settings.business_profile)
    setSeenCapabilities(settings.capabilities)
    if (untouched) {
      setProfile(settings.business_profile)
      setCapabilities(settings.capabilities)
    }
  }
  const [pending, setPending] = useState(false)
  const [requestError, setRequestError] = useState<string | null>(null)
  const [saved, setSaved] = useState(false)
  const receiptRef = useRef<HTMLParagraphElement>(null)
  const queryClient = useQueryClient()
  const validationError = capabilitiesError(profile, capabilities)
  const validationKey = validationError
    ? validationMessageKeys[validationError]
    : undefined
  const validationMessage = validationKey ? t(validationKey) : validationError
  const changeCount =
    (profile !== settings.business_profile ? 1 : 0) +
    capabilityRows.filter(
      (capability) =>
        capabilities[capability.key] !== settings.capabilities[capability.key]
    ).length
  const dirty = changeCount > 0
  useReportSettingsDirty("capabilities", canEdit && dirty)

  // After an inline save, keep focus on the focusable success receipt.
  useEffect(() => {
    if (saved) receiptRef.current?.focus()
  }, [saved])

  function chooseProfile(nextProfile: Profile) {
    setProfile(nextProfile)
    setCapabilities(
      nextProfile === "electronics"
        ? {
            device_identity: true,
            trade_ins: true,
            warranties: true,
            immediate_services: true,
            delivery: false,
          }
        : {
            device_identity: false,
            trade_ins: false,
            warranties: false,
            immediate_services: true,
            delivery: false,
          }
    )
    setRequestError(null)
    setSaved(false)
  }

  function discard() {
    setProfile(settings.business_profile)
    setCapabilities(settings.capabilities)
    setRequestError(null)
    setSaved(false)
  }

  // One save for the page: the shop type rewrites the switches, so the
  // switches never save on their own.
  async function save() {
    if (!canEdit || pending || !dirty || validationError) return
    setPending(true)
    setRequestError(null)
    setSaved(false)
    try {
      await businessAction(() =>
        patchSettings({
          business_profile: profile,
          capabilities,
        })
      )
      await queryClient.invalidateQueries({ queryKey: keys.settings })
      setSaved(true)
      toast.success(t("settings.capabilities.savedToast"))
    } catch (error) {
      setRequestError(errorMessage(error))
    } finally {
      setPending(false)
    }
  }

  const frozen = !canEdit || pending

  return (
    <section
      className="flex min-w-0 flex-col gap-6"
      aria-labelledby="capabilities-heading"
    >
      <SectionHeader
        section="capabilities"
        id="capabilities-heading"
        title={t("settings.section.capabilities")}
        description={t("settings.capabilities.description")}
      />
      {!canEdit ? (
        <SettingsPermissionNotice>
          {t("settings.capabilities.ownerOnly")}
        </SettingsPermissionNotice>
      ) : null}
      <SettingsGroup title={t("settings.capabilities.shopType")}>
        <SettingsRow
          label={t("settings.capabilities.shopTypeRow")}
          description={t("settings.capabilities.shopTypeHelp")}
          note={t("settings.capabilities.shopTypeSaved", {
            profile: t(profileLabel[settings.business_profile]),
          })}
          control="wide"
          disabled={!canEdit}
        >
          {(control) => (
            <RadioGroup
              {...control}
              value={profile}
              disabled={frozen}
              onValueChange={(value) => {
                if (value === "electronics" || value === "general_retail") {
                  chooseProfile(value)
                }
              }}
            >
              <Field orientation="horizontal">
                <RadioGroupItem
                  id="profile-electronics"
                  value="electronics"
                  disabled={frozen}
                />
                <FieldLabel htmlFor="profile-electronics">
                  {t("settings.capabilities.electronicsOption")}
                </FieldLabel>
              </Field>
              <Field orientation="horizontal">
                <RadioGroupItem
                  id="profile-general-retail"
                  value="general_retail"
                  disabled={frozen}
                />
                <FieldLabel htmlFor="profile-general-retail">
                  {t("settings.capabilities.generalRetailOption")}
                </FieldLabel>
              </Field>
            </RadioGroup>
          )}
        </SettingsRow>
      </SettingsGroup>
      <SettingsGroup
        title={t("settings.capabilities.features")}
        note={t("settings.capabilities.note")}
      >
        {capabilityRows.map((capability) => {
          const disabled =
            frozen ||
            (profile === "electronics" && capability.key === "device_identity")
          const id = `capability-${capability.key}`
          return (
            <SettingsRow
              key={capability.key}
              label={t(capability.label)}
              description={t(capability.description)}
              htmlFor={id}
              inline
              disabled={disabled}
              error={
                capability.key === "device_identity"
                  ? validationMessage
                  : undefined
              }
            >
              {(control) => (
                <Switch
                  {...control}
                  checked={capabilities[capability.key]}
                  disabled={disabled}
                  onCheckedChange={(next) => {
                    const nextValue = next === true
                    setCapabilities((current) => {
                      const updated = {
                        ...current,
                        [capability.key]: nextValue,
                      }
                      if (capability.key === "device_identity" && !nextValue) {
                        updated.trade_ins = false
                        updated.warranties = false
                      }
                      return updated
                    })
                    setRequestError(null)
                    setSaved(false)
                  }}
                />
              )}
            </SettingsRow>
          )
        })}
      </SettingsGroup>
      {saved && !dirty ? (
        <p ref={receiptRef} role="status" tabIndex={-1} className="text-sm">
          {t("settings.capabilities.savedReceipt")}
        </p>
      ) : null}
      {canEdit ? (
        <SettingsSaveBar
          count={changeCount}
          pending={pending}
          onSave={() => void save()}
          onDiscard={discard}
          saveLabel={t("settings.capabilities.save")}
          saveDisabled={Boolean(validationError)}
          error={
            requestError
              ? t("settings.capabilities.notSavedReason", {
                  reason: requestError,
                })
              : undefined
          }
        />
      ) : null}
    </section>
  )
}
