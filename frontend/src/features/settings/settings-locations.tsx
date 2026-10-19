import { useBusinessAction } from "@/lib/use-business-action"
import { useQueryClient, type UseQueryResult } from "@tanstack/react-query"
import { Location01Icon, Tag01Icon } from "@hugeicons/core-free-icons"
import { useRef, useState } from "react"
import { toast } from "sonner"

import { FormSheet } from "@/components/form-sheet"
import { InlineField } from "@/components/inline-field"
import { ErrorAlert, QueryGate } from "@/components/query-state"
import {
  SettingsGroup,
  SettingsList,
  SettingsListItem,
} from "@/components/settings-rows"
import { StatusBadge } from "@/components/staff-status"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyTitle,
} from "@/components/ui/empty"
import {
  Field,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
} from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Spinner } from "@/components/ui/spinner"
import { SectionTitle } from "@/components/workspace-heading"
import { createInventoryLocation, patchInventoryLocation } from "@/lib/api"
import { useT, type Translate } from "@/lib/i18n/i18n"
import { keys } from "@/lib/query-keys"
import { locationLabel } from "@/lib/location-label"
import type { InventoryLocation } from "@/lib/types"

import {
  ComparisonRows,
  SectionHeader,
  SettingsPermissionNotice,
  SuccessMessage,
} from "./settings-chrome"
import { errorMessage, type EditorStage } from "./settings-model"

/** The system location for stock on the way between locations. */
const TRANSIT_LOCATION_ID = "loc_transit"

function LocationType({ location }: { location: InventoryLocation }) {
  const t = useT()
  if (location.is_current)
    return <Badge>{t("settings.locations.typeMain")}</Badge>
  return (
    <span className="text-sm text-muted-foreground">
      {location.id === TRANSIT_LOCATION_ID
        ? t("settings.locations.typeTransit")
        : t("settings.locations.typeStock")}
    </span>
  )
}

/** Make main and Deactivate/Activate for one location row. */
function LocationActions({
  location,
  busy,
  editing,
  detailsId,
  onToggleEdit,
  onUpdate,
}: {
  location: InventoryLocation
  busy: boolean
  /** Whether the name and code rows are open under this location. */
  editing: boolean
  detailsId: string
  onToggleEdit: () => void
  onUpdate: (
    location: InventoryLocation,
    body: { is_active?: boolean; is_current?: boolean },
    success: string
  ) => Promise<void>
}) {
  const t = useT()
  const reasonId = `location-${location.id}-main-reason`
  return (
    <div className="flex flex-col items-end gap-1">
      <div className="flex flex-wrap justify-end gap-2">
        {location.id === TRANSIT_LOCATION_ID ? null : (
          <Button
            type="button"
            size="sm"
            variant="ghost"
            aria-expanded={editing}
            aria-controls={editing ? detailsId : undefined}
            aria-label={
              editing
                ? undefined
                : t("settings.locations.editLabel", {
                    name: locationLabel(location),
                  })
            }
            onClick={onToggleEdit}
          >
            {editing
              ? t("settings.locations.done")
              : t("settings.locations.edit")}
          </Button>
        )}
        {!location.is_current && location.can_be_current ? (
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={busy}
            onClick={() =>
              void onUpdate(
                location,
                { is_current: true },
                t("settings.locations.mainUpdated")
              )
            }
          >
            {busy ? <Spinner data-icon="inline-start" /> : null}
            {t("settings.locations.makeMain")}
          </Button>
        ) : null}
        {location.id === TRANSIT_LOCATION_ID ? null : (
          <Button
            type="button"
            size="sm"
            variant="ghost"
            disabled={location.is_current || busy}
            aria-describedby={location.is_current ? reasonId : undefined}
            onClick={() =>
              void onUpdate(
                location,
                { is_active: !location.is_active },
                location.is_active
                  ? t("settings.locations.deactivated")
                  : t("settings.locations.activated")
              )
            }
          >
            {location.is_active
              ? t("settings.locations.deactivate")
              : t("settings.locations.activate")}
          </Button>
        )}
      </div>
      {location.is_current ? (
        <p id={reasonId} className="text-end text-xs text-muted-foreground">
          {t("settings.locations.mainReason")}
        </p>
      ) : null}
    </div>
  )
}

// The server allows 120 characters. The field counts UTF-16 units, so it
// leaves room for characters outside the basic plane; the check below
// counts real characters, like the server.
const NAME_INPUT_LIMIT = 240

/**
 * A location's name and code, each edited in place (the InlineField
 * standard) under its row. The add sheet's checks apply; the server
 * stores the code in capitals.
 */
function LocationDetails({
  location,
  id,
  onSave,
}: {
  location: InventoryLocation
  id: string
  onSave: (
    location: InventoryLocation,
    body: { code?: string; name?: string }
  ) => Promise<void>
}) {
  const t = useT()
  return (
    <dl id={id} className="@container mt-2 text-sm">
      <InlineField
        icon={Location01Icon}
        label={t("settings.locations.nameLabel")}
        // The seeded location reads "Main shop" until it is renamed.
        value={locationLabel(location)}
        addLabel={t("settings.locations.nameLabel")}
        editor={{ kind: "text", maxLength: NAME_INPUT_LIMIT }}
        canEdit
        validate={(value) => nameError(value, t)}
        onSave={(value) => onSave(location, { name: value.trim() })}
      />
      <InlineField
        icon={Tag01Icon}
        label={t("settings.locations.codeLabel")}
        value={location.code}
        addLabel={t("settings.locations.codeLabel")}
        editor={{ kind: "text", code: true, maxLength: 24 }}
        canEdit
        validate={(value) => codeError(value, t)}
        onSave={(value) => {
          const code = value.trim().toUpperCase()
          // "main" over "MAIN" is the code already stored: nothing to save.
          if (code === location.code) return Promise.resolve(false)
          return onSave(location, { code })
        }}
      />
    </dl>
  )
}

function codeError(value: string, t: Translate) {
  const code = value.trim().toUpperCase()
  if (!/^[A-Z0-9][A-Z0-9-]{1,23}$/.test(code)) {
    return t("settings.locations.codeInvalid")
  }
  return undefined
}

function nameError(value: string, t: Translate) {
  const name = value.trim()
  if (!name) return t("settings.locations.nameRequired")
  if (Array.from(name).length > 120) return t("settings.locations.nameTooLong")
  return undefined
}

export function LocationsSection({
  locations,
  canManage,
}: {
  locations: UseQueryResult<InventoryLocation[], Error>
  canManage: boolean
}) {
  const t = useT()
  const businessAction = useBusinessAction()

  const [createOpen, setCreateOpen] = useState(false)
  const [stage, setStage] = useState<EditorStage>("edit")
  const [name, setName] = useState("")
  const [code, setCode] = useState("")
  const [pending, setPending] = useState(false)
  const [requestError, setRequestError] = useState<string | null>(null)
  // The add sheet keeps its own error so a failed add never shows on the page.
  const [createError, setCreateError] = useState<string | null>(null)
  const [actionId, setActionId] = useState<string | null>(null)
  const [editingId, setEditingId] = useState<string | null>(null)
  const nameRef = useRef<HTMLInputElement>(null)
  const reviewRef = useRef<HTMLHeadingElement>(null)
  const queryClient = useQueryClient()
  const validationError = nameError(name, t) ?? codeError(code, t)

  function resetDraft() {
    setName("")
    setCode("")
    setStage("edit")
    setCreateError(null)
  }

  async function updateLocation(
    location: InventoryLocation,
    body: { is_active?: boolean; is_current?: boolean },
    success: string
  ) {
    setActionId(location.id)
    setRequestError(null)
    try {
      await businessAction(() => patchInventoryLocation(location.id, body))
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: keys.inventoryLocations }),
        queryClient.invalidateQueries({ queryKey: keys.reports.stock }),
      ])
      toast.success(success)
    } catch (error) {
      setRequestError(errorMessage(error))
    } finally {
      setActionId(null)
    }
  }

  // Errors show in the field being edited, so a failed save throws here.
  async function saveDetails(
    location: InventoryLocation,
    body: { code?: string; name?: string }
  ) {
    await businessAction(() => patchInventoryLocation(location.id, body))
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: keys.inventoryLocations }),
      queryClient.invalidateQueries({ queryKey: keys.reports.stock }),
    ])
  }

  return (
    <section
      className="flex min-w-0 flex-col gap-6"
      aria-labelledby="locations-heading"
    >
      <SectionHeader
        section="locations"
        id="locations-heading"
        title={t("settings.section.locations")}
        description={t("settings.locations.description")}
        primaryAction={
          canManage
            ? {
                label: t("settings.locations.add"),
                shortLabel: t("settings.locations.addShort"),
                onClick: () => {
                  // A finished add starts the next one blank.
                  if (stage === "success") resetDraft()
                  setCreateOpen(true)
                },
              }
            : null
        }
      />
      {!canManage ? (
        <SettingsPermissionNotice>
          {t("settings.locations.viewOnly")}
        </SettingsPermissionNotice>
      ) : null}
      {requestError ? (
        <ErrorAlert
          error={new Error(requestError)}
          title={t("settings.locations.notChanged")}
        />
      ) : null}
      <SettingsGroup
        title={t("settings.locations.byLocationTitle")}
        description={t("settings.locations.byLocationDescription")}
      >
        <QueryGate
          isPending={locations.isPending}
          error={locations.error}
          errorTitle={t("settings.locations.unavailable")}
          recovery={errorMessage(locations.error)}
          onRetry={() => void locations.refetch()}
          isRetrying={locations.isFetching}
        >
          {locations.data?.length ? (
            <SettingsList
              aria-label={t("settings.locations.caption")}
              className="border-y-0"
            >
              {locations.data.map((row) => (
                <SettingsListItem
                  key={row.id}
                  title={<span dir="auto">{locationLabel(row)}</span>}
                  description={
                    <span className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-xs" dir="ltr">
                        {row.code}
                      </span>
                      <LocationType location={row} />
                      <StatusBadge
                        value={row.is_active ? "active" : "inactive"}
                      />
                    </span>
                  }
                  actions={
                    canManage ? (
                      <LocationActions
                        location={row}
                        busy={actionId === row.id}
                        editing={editingId === row.id}
                        detailsId={`location-${row.id}-details`}
                        onToggleEdit={() =>
                          setEditingId((current) =>
                            current === row.id ? null : row.id
                          )
                        }
                        onUpdate={updateLocation}
                      />
                    ) : undefined
                  }
                >
                  {canManage && editingId === row.id ? (
                    <LocationDetails
                      location={row}
                      id={`location-${row.id}-details`}
                      onSave={saveDetails}
                    />
                  ) : null}
                </SettingsListItem>
              ))}
            </SettingsList>
          ) : (
            <Empty variant="compact">
              <EmptyHeader>
                <EmptyTitle>{t("settings.locations.emptyTitle")}</EmptyTitle>
                <EmptyDescription>
                  {t("settings.locations.emptyDescription")}
                </EmptyDescription>
              </EmptyHeader>
            </Empty>
          )}
        </QueryGate>
      </SettingsGroup>
      <FormSheet
        open={createOpen}
        onOpenChange={setCreateOpen}
        title={
          stage === "edit"
            ? t("settings.locations.add")
            : stage === "review"
              ? t("settings.locations.review")
              : t("settings.locations.addedTitle")
        }
        description={
          stage === "success"
            ? t("settings.locations.listUpToDate")
            : t("settings.locations.step", { step: stage === "edit" ? 1 : 2 })
        }
        dirty={stage !== "success" && (name !== "" || code !== "")}
        pending={pending}
        onDiscard={resetDraft}
        initialFocusRef={stage === "review" ? reviewRef : nameRef}
        footer={
          stage === "edit" ? (
            <>
              <Button
                type="button"
                variant="outline"
                onClick={() => setCreateOpen(false)}
              >
                {t("settings.locations.cancel")}
              </Button>
              <Button
                type="button"
                disabled={Boolean(validationError)}
                onClick={() => setStage("review")}
              >
                {t("settings.locations.review")}
              </Button>
            </>
          ) : stage === "review" ? (
            <>
              <Button
                type="button"
                variant="outline"
                disabled={pending}
                onClick={() => setStage("edit")}
              >
                {t("settings.locations.back")}
              </Button>
              <Button
                type="button"
                disabled={pending}
                onClick={async () => {
                  setPending(true)
                  setCreateError(null)
                  try {
                    await businessAction(() =>
                      createInventoryLocation({
                        name: name.trim(),
                        code: code.trim().toUpperCase(),
                      })
                    )
                    await Promise.all([
                      queryClient.invalidateQueries({
                        queryKey: keys.inventoryLocations,
                      }),
                      queryClient.invalidateQueries({
                        queryKey: keys.reports.stock,
                      }),
                    ])
                    setStage("success")
                    toast.success(t("settings.locations.added"))
                  } catch (error) {
                    setCreateError(errorMessage(error))
                  } finally {
                    setPending(false)
                  }
                }}
              >
                {pending ? <Spinner data-icon="inline-start" /> : null}
                {t("settings.locations.add")}
              </Button>
            </>
          ) : (
            <Button type="button" onClick={() => setCreateOpen(false)}>
              {t("settings.locations.done")}
            </Button>
          )
        }
      >
        {stage === "edit" ? (
          <FieldGroup>
            <Field data-invalid={Boolean(nameError(name, t)) || undefined}>
              <FieldLabel htmlFor="location-name">
                {t("settings.locations.nameLabel")}
              </FieldLabel>
              <Input
                ref={nameRef}
                id="location-name"
                value={name}
                maxLength={NAME_INPUT_LIMIT}
                aria-invalid={Boolean(nameError(name, t)) || undefined}
                aria-describedby={
                  nameError(name, t) ? "location-name-error" : undefined
                }
                onChange={(event) => setName(event.target.value)}
              />
              <FieldError id="location-name-error">
                {nameError(name, t)}
              </FieldError>
            </Field>
            <Field data-invalid={Boolean(codeError(code, t)) || undefined}>
              <FieldLabel htmlFor="location-code">
                {t("settings.locations.codeLabel")}
              </FieldLabel>
              <Input
                id="location-code"
                value={code}
                maxLength={24}
                autoCapitalize="characters"
                dir="ltr"
                aria-invalid={Boolean(codeError(code, t)) || undefined}
                aria-describedby={
                  codeError(code, t)
                    ? "location-code-help location-code-error"
                    : "location-code-help"
                }
                onChange={(event) => setCode(event.target.value.toUpperCase())}
              />
              <FieldDescription id="location-code-help">
                {t("settings.locations.codeHelp")}
              </FieldDescription>
              <FieldError id="location-code-error">
                {codeError(code, t)}
              </FieldError>
            </Field>
          </FieldGroup>
        ) : stage === "review" ? (
          <div className="flex flex-col gap-4">
            <SectionTitle
              ref={reviewRef}
              level={3}
              tabIndex={-1}
              className="outline-none"
            >
              {t("settings.locations.confirmEmpty")}
            </SectionTitle>
            <ComparisonRows
              rows={[
                {
                  label: t("settings.locations.rowName"),
                  saved: t("settings.locations.new"),
                  proposed: name.trim(),
                },
                {
                  label: t("settings.locations.rowCode"),
                  saved: t("settings.locations.new"),
                  proposed: code.trim().toUpperCase(),
                },
                {
                  label: t("settings.locations.rowStock"),
                  saved: t("settings.locations.noStock"),
                  proposed: t("settings.locations.emptyStock"),
                },
              ]}
            />
            {createError ? (
              <ErrorAlert
                error={new Error(createError)}
                title={t("settings.locations.notAdded")}
              />
            ) : null}
          </div>
        ) : (
          <SuccessMessage
            title={t("settings.locations.addedTitle")}
            description={t("settings.locations.readyForTransfers")}
          />
        )}
      </FormSheet>
    </section>
  )
}
