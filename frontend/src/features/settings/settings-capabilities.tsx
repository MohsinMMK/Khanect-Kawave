import { useBusinessAction } from "@/lib/use-business-action"
import { SquareLock02Icon } from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import { useQueryClient } from "@tanstack/react-query"
import { useEffect, useId, useRef, useState } from "react"
import { toast } from "@/lib/toast"

import {
  SettingsGroup,
  SettingsRow,
  SettingsSaveBar,
} from "@/components/settings-rows"
import {
  Field,
  FieldContent,
  FieldDescription,
  FieldLabel,
  FieldTitle,
} from "@/components/ui/field"
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group"
import { Switch } from "@/components/ui/switch"
import { patchSettings } from "@/lib/api"
import { useT } from "@/lib/i18n/i18n"
import { keys } from "@/lib/query-keys"
import { businessQueryKey } from "@/lib/session-runtime"
import type { RetailCapabilities, ShopSettings } from "@/lib/types"

import type { MessageKey } from "@/lib/i18n/i18n"

import { useReportSettingsDirty } from "./settings-dirty"
import { SectionHeader, SettingsPermissionNotice } from "./settings-chrome"
import { errorMessage } from "./settings-model"
import {
  CAPABILITY_ROWS,
  capabilitiesAfter,
  capabilitiesError,
  capabilityLocked,
  shopTypeChoices,
  withCapability,
  type ShopTypeChoice,
} from "./shop-types"

/** The feature switches in the groups of the picture: selling, then phones. */
const FEATURE_GROUPS: ReadonlyArray<{
  title: MessageKey
  keys: ReadonlyArray<keyof RetailCapabilities>
}> = [
  {
    title: "settings.capabilities.group.selling",
    keys: ["immediate_services", "delivery", "table_service", "rooms"],
  },
  {
    title: "settings.capabilities.group.devices",
    keys: ["device_identity", "trade_ins", "warranties"],
  },
]

/**
 * Settings › Features: the shop type (one choice card per type the server
 * offers) and feature switches are rows saved together with the page save
 * bar. They do not apply instantly, because choosing a shop type moves the
 * switches the owner has not changed (`capabilitiesAfter`) and IMEI tracking, trade-ins and warranties move together
 * (`withCapability`).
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
  const choiceId = useId()

  const choices = shopTypeChoices(settings.business_types)
  const [profile, setProfile] = useState(settings.business_profile)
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
      CAPABILITY_ROWS.every(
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
  const chosen = choices.find((choice) => choice.value === profile)
  const validationError = capabilitiesError(chosen, capabilities)
  const validationMessage = validationError ? t(validationError) : undefined
  const changeCount =
    (profile !== settings.business_profile ? 1 : 0) +
    CAPABILITY_ROWS.filter(
      (capability) =>
        capabilities[capability.key] !== settings.capabilities[capability.key]
    ).length
  const dirty = changeCount > 0
  useReportSettingsDirty("capabilities", canEdit && dirty)

  // After an inline save, keep focus on the focusable success receipt.
  useEffect(() => {
    if (saved) receiptRef.current?.focus()
  }, [saved])

  function chooseProfile(shopType: ShopTypeChoice) {
    setProfile(shopType.value)
    setCapabilities(capabilitiesAfter(choices, settings, shopType))
    setRequestError(null)
    setSaved(false)
  }

  function discard() {
    setProfile(settings.business_profile)
    setCapabilities(settings.capabilities)
    setRequestError(null)
    setSaved(false)
  }

  // One save for the page: the shop type moves the switches, so the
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
      // The save moved the configuration version; Shop profile must reload
      // it or its next save is refused as a conflict.
      queryClient.removeQueries({
        queryKey: businessQueryKey(["business", "configuration"]),
      })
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
      />
      {!canEdit ? (
        <SettingsPermissionNotice>
          {t("settings.capabilities.ownerOnly")}
        </SettingsPermissionNotice>
      ) : null}
      <SettingsGroup title={t("settings.capabilities.shopType")} hideTitle>
        <SettingsRow
          label={t("settings.capabilities.shopType")}
          description={t("settings.capabilities.shopTypeHelp")}
          control="stack"
          disabled={!canEdit}
        >
          {(control) => (
            <RadioGroup
              {...control}
              value={profile}
              disabled={frozen}
              onValueChange={(value) => {
                const shopType = choices.find(
                  (candidate) => candidate.value === value
                )
                if (shopType) chooseProfile(shopType)
              }}
              className="@md/field-group:grid-cols-2"
            >
              {choices.map((shopType) => {
                const id = `${choiceId}-${shopType.value}`
                return (
                  <FieldLabel key={shopType.value} htmlFor={id}>
                    <Field
                      orientation="horizontal"
                      data-disabled={frozen ? true : undefined}
                    >
                      <HugeiconsIcon
                        icon={shopType.icon}
                        aria-hidden="true"
                        className="size-5 shrink-0 text-muted-foreground"
                      />
                      <FieldContent>
                        <FieldTitle>{t(shopType.label)}</FieldTitle>
                        <FieldDescription>
                          {t(shopType.description)}
                        </FieldDescription>
                      </FieldContent>
                      <RadioGroupItem
                        id={id}
                        value={shopType.value}
                        disabled={frozen}
                      />
                    </Field>
                  </FieldLabel>
                )
              })}
            </RadioGroup>
          )}
        </SettingsRow>
      </SettingsGroup>
      {FEATURE_GROUPS.map((group, index) => (
        <SettingsGroup
          key={group.title}
          title={t(group.title)}
          note={
            index === FEATURE_GROUPS.length - 1
              ? t("settings.capabilities.note")
              : undefined
          }
        >
          {CAPABILITY_ROWS.filter((capability) =>
            group.keys.includes(capability.key)
          ).map((capability) => {
            const locked = capabilityLocked(chosen, capability.key)
            const disabled = frozen || locked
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
                  <div className="flex items-center gap-2">
                    {locked && chosen ? (
                      <span className="flex items-center gap-1 text-xs text-muted-foreground">
                        <HugeiconsIcon
                          icon={SquareLock02Icon}
                          aria-hidden="true"
                          className="size-3.5"
                        />
                        {t(
                          capabilities[capability.key]
                            ? "settings.capabilities.lockedOn"
                            : "settings.capabilities.lockedOff",
                          { type: t(chosen.label) }
                        )}
                      </span>
                    ) : null}
                    <Switch
                      {...control}
                      checked={capabilities[capability.key]}
                      disabled={disabled}
                      onCheckedChange={(next) => {
                        setCapabilities((current) =>
                          withCapability(current, capability.key, next === true)
                        )
                        setRequestError(null)
                        setSaved(false)
                      }}
                    />
                  </div>
                )}
              </SettingsRow>
            )
          })}
        </SettingsGroup>
      ))}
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
