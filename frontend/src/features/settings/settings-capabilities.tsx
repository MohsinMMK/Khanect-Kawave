import { useBusinessAction } from "@/lib/use-business-action"
import { RecordPanel } from "@/components/ui/record-panel"
import { Edit02Icon, InformationCircleIcon } from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import { useQueryClient } from "@tanstack/react-query"
import { useRef, useState } from "react"
import { toast } from "sonner"

import { FormSheet } from "@/components/form-sheet"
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

import {
  ComparisonRows,
  SectionHeader,
  SettingsPermissionNotice,
  SuccessMessage,
} from "./settings-chrome"
import {
  capabilitiesError,
  errorMessage,
  type EditorStage,
} from "./settings-model"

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

function capabilitySummary(capabilities: RetailCapabilities): string {
  const enabled = capabilityRows
    .filter((capability) => capabilities[capability.key])
    .map((capability) => capability.label)
  return enabled.length ? enabled.join(", ") : "No optional workflows"
}

export function CapabilitiesSection({
  settings,
  canEdit,
}: {
  settings: ShopSettings
  canEdit: boolean
}) {
  const businessAction = useBusinessAction()

  const [editorOpen, setEditorOpen] = useState(false)
  const [stage, setStage] = useState<EditorStage>("edit")
  const [profile, setProfile] = useState<Profile>(settings.business_profile)
  const [capabilities, setCapabilities] = useState<RetailCapabilities>(
    settings.capabilities
  )
  const [pending, setPending] = useState(false)
  const [requestError, setRequestError] = useState<string | null>(null)
  const queryClient = useQueryClient()
  const reviewHeadingRef = useRef<HTMLHeadingElement>(null)
  const profileInputRef = useRef<HTMLButtonElement>(null)
  const validationError = capabilitiesError(profile, capabilities)
  const dirty =
    profile !== settings.business_profile ||
    capabilityRows.some(
      (capability) =>
        capabilities[capability.key] !== settings.capabilities[capability.key]
    )

  function resetDraft() {
    setProfile(settings.business_profile)
    setCapabilities(settings.capabilities)
    setStage("edit")
    setRequestError(null)
  }

  function openEditor() {
    resetDraft()
    setEditorOpen(true)
  }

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
  }

  return (
    <section
      className="flex min-w-0 flex-col gap-4"
      aria-labelledby="capabilities-heading"
    >
      <SectionHeader
        id="capabilities-heading"
        title="Business capabilities"
        description="Choose the workflows this shop uses. Saved choices guide the next retail phases."
        action={
          canEdit ? (
            <Button type="button" onClick={openEditor}>
              <HugeiconsIcon
                icon={Edit02Icon}
                data-icon="inline-start"
                aria-hidden="true"
              />
              Edit capabilities
            </Button>
          ) : undefined
        }
      />
      <RecordPanel>
        <div className="border-b px-4 py-3">
          <h3 className="font-medium">Current configuration</h3>
          <p className="mt-1 text-sm text-muted-foreground">
            Server-backed configuration shared by staff. Appearance remains
            local to this device.
          </p>
        </div>
        <dl className="divide-y">
          <div className="grid gap-1 px-4 py-3 @lg/settings:grid-cols-[11rem_minmax(0,1fr)]">
            <dt className="text-sm text-muted-foreground">Business profile</dt>
            <dd className="font-medium">
              {profileLabel[settings.business_profile]}
            </dd>
          </div>
          <div className="grid gap-1 px-4 py-3 @lg/settings:grid-cols-[11rem_minmax(0,1fr)]">
            <dt className="text-sm text-muted-foreground">Enabled workflows</dt>
            <dd className="break-words">
              {capabilitySummary(settings.capabilities)}
            </dd>
          </div>
        </dl>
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
      <FormSheet
        open={editorOpen}
        onOpenChange={setEditorOpen}
        title={
          stage === "edit"
            ? "Edit business capabilities"
            : stage === "review"
              ? "Review business capabilities"
              : "Business capabilities saved"
        }
        description={
          stage === "success"
            ? "The saved configuration will be available to staff after refresh."
            : "Step " + (stage === "edit" ? 1 : 2) + " of 2"
        }
        dirty={stage !== "success" && dirty}
        pending={pending}
        onDiscard={resetDraft}
        initialFocusRef={
          stage === "review" ? reviewHeadingRef : profileInputRef
        }
        footer={
          stage === "edit" ? (
            <>
              <Button
                type="button"
                variant="outline"
                disabled={pending}
                onClick={() => setEditorOpen(false)}
              >
                Cancel
              </Button>
              <Button
                type="button"
                disabled={Boolean(validationError) || !dirty}
                onClick={() => {
                  setStage("review")
                  requestAnimationFrame(() => reviewHeadingRef.current?.focus())
                }}
              >
                Review changes
              </Button>
            </>
          ) : stage === "review" ? (
            <>
              <Button
                type="button"
                variant="outline"
                disabled={pending}
                onClick={() => {
                  setStage("edit")
                  requestAnimationFrame(() => profileInputRef.current?.focus())
                }}
              >
                Back
              </Button>
              <Button
                type="button"
                disabled={pending}
                onClick={async () => {
                  setPending(true)
                  setRequestError(null)
                  try {
                    await businessAction(() =>
                      patchSettings({
                        business_profile: profile,
                        capabilities,
                      })
                    )
                    void queryClient.invalidateQueries({
                      queryKey: keys.settings,
                    })
                    setStage("success")
                    toast.success("Business capabilities saved")
                  } catch (error) {
                    setRequestError(errorMessage(error))
                  } finally {
                    setPending(false)
                  }
                }}
              >
                {pending ? (
                  <>
                    <Spinner data-icon="inline-start" /> Saving…
                  </>
                ) : (
                  "Save capabilities"
                )}
              </Button>
            </>
          ) : (
            <Button type="button" onClick={() => setEditorOpen(false)}>
              Done
            </Button>
          )
        }
      >
        {stage === "edit" ? (
          <FieldGroup density="comfortable">
            <FieldSet>
              <FieldLegend variant="label">Business profile</FieldLegend>
              <RadioGroup
                value={profile}
                onValueChange={(value) => {
                  if (value === "electronics" || value === "general_retail") {
                    chooseProfile(value)
                  }
                }}
              >
                <Field orientation="horizontal">
                  <RadioGroupItem
                    ref={profileInputRef}
                    id="profile-electronics"
                    value="electronics"
                  />
                  <FieldLabel htmlFor="profile-electronics">
                    Electronics — preserve device identity, trade-ins,
                    warranties, and services.
                  </FieldLabel>
                </Field>
                <Field orientation="horizontal">
                  <RadioGroupItem
                    id="profile-general-retail"
                    value="general_retail"
                  />
                  <FieldLabel htmlFor="profile-general-retail">
                    General retail — start with quantity goods and immediate
                    services.
                  </FieldLabel>
                </Field>
              </RadioGroup>
              <FieldDescription>
                Selecting a profile proposes its compatible defaults. You can
                then refine the enabled workflows.
              </FieldDescription>
            </FieldSet>
            <FieldSet>
              <FieldLegend variant="label">Enabled workflows</FieldLegend>
              {capabilityRows.map((capability) => {
                const disabled =
                  profile === "electronics" &&
                  capability.key === "device_identity"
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
        ) : stage === "review" ? (
          <div className="flex flex-col gap-4">
            <h3
              ref={reviewHeadingRef}
              tabIndex={-1}
              className="font-heading text-lg font-semibold outline-none"
            >
              Confirm the configuration
            </h3>
            <ComparisonRows
              rows={[
                {
                  label: "Business profile",
                  saved: profileLabel[settings.business_profile],
                  proposed: profileLabel[profile],
                },
                {
                  label: "Enabled workflows",
                  saved: capabilitySummary(settings.capabilities),
                  proposed: capabilitySummary(capabilities),
                },
              ]}
            />
            <p className="text-sm text-muted-foreground">
              Existing device records and posted documents are retained. This
              setting does not post a financial transaction.
            </p>
            {requestError ? (
              <ErrorAlert
                error={new Error(requestError)}
                title="Business capabilities were not saved"
              />
            ) : null}
          </div>
        ) : (
          <SuccessMessage
            title="Business capabilities saved"
            description="The new profile and enabled workflows are now stored for this shop."
          />
        )}
      </FormSheet>
    </section>
  )
}
