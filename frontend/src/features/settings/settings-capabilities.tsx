import { useBusinessAction } from "@/lib/use-business-action"
import { RecordPanel } from "@/components/ui/record-panel"
import { InformationCircleIcon } from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import { useQueryClient } from "@tanstack/react-query"
import { useEffect, useRef, useState } from "react"
import { toast } from "sonner"

import { ErrorAlert } from "@/components/query-state"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import {
  Field,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
  FieldLegend,
  FieldSet,
} from "@/components/ui/field"
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group"
import { Spinner } from "@/components/ui/spinner"
import { patchSettings } from "@/lib/api"
import { keys } from "@/lib/query-keys"
import type { RetailCapabilities, ShopSettings } from "@/lib/types"

import { useReportSettingsDirty } from "./settings-dirty"
import { SectionHeader, SettingsPermissionNotice } from "./settings-chrome"
import { capabilitiesError, errorMessage } from "./settings-model"

type Profile = ShopSettings["business_profile"]

const profileLabel: Record<Profile, string> = {
  electronics: "Electronics",
  general_retail: "General retail",
}

const capabilityRows: Array<{
  key: keyof RetailCapabilities
  label: string
  description: string
}> = [
  {
    key: "device_identity",
    label: "Device identity",
    description:
      "Show IMEI and serial workflows for uniquely identified stock.",
  },
  {
    key: "trade_ins",
    label: "Trade-ins",
    description:
      "Allow the existing buyback and trade-in workflow for identified devices.",
  },
  {
    key: "warranties",
    label: "Warranty tracking",
    description:
      "Use the existing device warranty snapshots and claim history.",
  },
  {
    key: "immediate_services",
    label: "Immediate services",
    description: "Offer non-stock service lines in the current sale workflow.",
  },
  {
    key: "delivery",
    label: "Delivery",
    description:
      "Show manual local delivery tracking for posted physical sales. No carrier or messaging provider is implied.",
  },
]

/**
 * Settings › Capabilities: the profile radio and workflow switches edit
 * inline in one card behind a scoped Save. The Save stays because choosing a
 * profile rewrites the switches, and turning off device identity clears
 * trade-ins and warranties, so individual switches cannot apply instantly.
 */
export function CapabilitiesSection({
  settings,
  canEdit,
}: {
  settings: ShopSettings
  canEdit: boolean
}) {
  const businessAction = useBusinessAction()

  const [profile, setProfile] = useState<Profile>(settings.business_profile)
  const [capabilities, setCapabilities] = useState<RetailCapabilities>(
    settings.capabilities
  )
  const [pending, setPending] = useState(false)
  const [requestError, setRequestError] = useState<string | null>(null)
  const [saved, setSaved] = useState(false)
  const receiptRef = useRef<HTMLParagraphElement>(null)
  const queryClient = useQueryClient()
  const validationError = capabilitiesError(profile, capabilities)
  const dirty =
    profile !== settings.business_profile ||
    capabilityRows.some(
      (capability) =>
        capabilities[capability.key] !== settings.capabilities[capability.key]
    )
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

  // Orchestrator decision: one Save stays for the whole card — the profile radio rewrites the switches, so switches never save instantly.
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
      toast.success("Business capabilities saved")
    } catch (error) {
      setRequestError(errorMessage(error))
    } finally {
      setPending(false)
    }
  }

  const frozen = !canEdit || pending

  return (
    <section
      className="flex min-w-0 flex-col gap-4"
      aria-labelledby="capabilities-heading"
    >
      <SectionHeader
        id="capabilities-heading"
        title="Business capabilities"
        description="Choose the workflows this shop uses. Saved choices guide the next retail phases."
      />
      <RecordPanel
        padding="default"
        spacing="default"
        className="flex flex-col"
      >
        <FieldGroup density="comfortable">
          <FieldSet>
            <FieldLegend variant="label">Business profile</FieldLegend>
            <RadioGroup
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
                  Electronics — preserve device identity, trade-ins, warranties,
                  and services.
                </FieldLabel>
              </Field>
              <Field orientation="horizontal">
                <RadioGroupItem
                  id="profile-general-retail"
                  value="general_retail"
                  disabled={frozen}
                />
                <FieldLabel htmlFor="profile-general-retail">
                  General retail — start with quantity goods and immediate
                  services.
                </FieldLabel>
              </Field>
            </RadioGroup>
            <FieldDescription>
              Selecting a profile proposes its compatible defaults. You can then
              refine the enabled workflows before saving. Currently saved:{" "}
              {profileLabel[settings.business_profile]}.
            </FieldDescription>
          </FieldSet>
          <FieldSet>
            <FieldLegend variant="label">Enabled workflows</FieldLegend>
            {capabilityRows.map((capability) => {
              const disabled =
                frozen ||
                (profile === "electronics" &&
                  capability.key === "device_identity")
              const checked = capabilities[capability.key]
              return (
                <Field key={capability.key} orientation="horizontal">
                  <Checkbox
                    id={`capability-${capability.key}`}
                    checked={checked}
                    disabled={disabled}
                    onCheckedChange={(next) => {
                      const nextValue = next === true
                      setCapabilities((current) => {
                        const updated = {
                          ...current,
                          [capability.key]: nextValue,
                        }
                        if (
                          capability.key === "device_identity" &&
                          !nextValue
                        ) {
                          updated.trade_ins = false
                          updated.warranties = false
                        }
                        return updated
                      })
                      setRequestError(null)
                      setSaved(false)
                    }}
                  />
                  <FieldLabel htmlFor={`capability-${capability.key}`}>
                    <span>{capability.label}</span>
                    <span className="font-normal text-muted-foreground">
                      {capability.description}
                    </span>
                  </FieldLabel>
                </Field>
              )
            })}
            <FieldError>{validationError}</FieldError>
          </FieldSet>
        </FieldGroup>
        {requestError ? (
          <ErrorAlert
            error={new Error(requestError)}
            title="Business capabilities were not saved"
          />
        ) : null}
        {saved && !dirty ? (
          <p ref={receiptRef} role="status" tabIndex={-1} className="text-sm">
            Business capabilities saved. The new profile and enabled workflows
            are now stored for this shop.
          </p>
        ) : null}
        {canEdit ? (
          <div className="flex flex-wrap items-center gap-3">
            <Button
              type="button"
              disabled={pending || !dirty || Boolean(validationError)}
              onClick={() => void save()}
            >
              {pending ? (
                <>
                  <Spinner data-icon="inline-start" /> Saving…
                </>
              ) : (
                "Save capabilities"
              )}
            </Button>
            {dirty && !pending ? (
              <Button type="button" variant="ghost" onClick={discard}>
                Discard changes
              </Button>
            ) : null}
            <span className="text-sm text-muted-foreground" aria-live="polite">
              {dirty ? "Unsaved changes." : "No unsaved changes."}
            </span>
          </div>
        ) : null}
      </RecordPanel>
      <p className="flex items-start gap-2 text-sm text-muted-foreground">
        <HugeiconsIcon
          icon={InformationCircleIcon}
          className="mt-0.5 size-4 shrink-0"
          aria-hidden="true"
        />
        Changing this configuration does not alter posted documents, inventory,
        device records, balances, or accounting policy.
      </p>
      {!canEdit ? (
        <SettingsPermissionNotice>
          Only the owner can change business capabilities. Your role can still
          view the saved configuration.
        </SettingsPermissionNotice>
      ) : null}
    </section>
  )
}
