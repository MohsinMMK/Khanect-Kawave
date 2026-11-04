import { useBusinessAction } from "@/lib/use-business-action"
import { useQueryClient, type UseQueryResult } from "@tanstack/react-query"
import {
  ArrowReloadHorizontalIcon,
  Home01Icon,
  Location01Icon,
  MoreHorizontalIcon,
  PencilEdit02Icon,
  TruckDeliveryIcon,
  UnavailableIcon,
} from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import { useId, useRef, useState, type RefObject } from "react"
import { toast } from "@/lib/toast"

import { FormSheet } from "@/components/form-sheet"
import { InlineField } from "@/components/inline-field"
import { ErrorAlert, QueryGate } from "@/components/query-state"
import { RECORD_ROWS } from "@/components/record-profile"
import {
  SettingsGroup,
  SettingsList,
  SettingsListIcon,
  SettingsListItem,
} from "@/components/settings-rows"
import { StatusBadge } from "@/components/staff-status"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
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

/** One status per row: Main location, Stock on the way, Active or Inactive. */
function LocationBadge({ location }: { location: InventoryLocation }) {
  const t = useT()
  if (location.is_current)
    return <Badge>{t("settings.locations.typeMain")}</Badge>
  if (location.id === TRANSIT_LOCATION_ID)
    return (
      <Badge variant="outline">{t("settings.locations.typeTransit")}</Badge>
    )
  return <StatusBadge value={location.is_active ? "active" : "inactive"} />
}

type LocationUpdate = (
  location: InventoryLocation,
  body: { is_active?: boolean; is_current?: boolean },
  success: string
) => Promise<void>

/**
 * The ⋯ menu of one location row: Edit (opens the name and code under the
 * row), Make main location, and Deactivate or Reactivate. The main
 * location's Deactivate stays listed, disabled, with its reason. The
 * in-transit location has no Edit or Deactivate.
 */
function LocationMenu({
  location,
  busy,
  detailsId,
  triggerRef,
  onEdit,
  onUpdate,
}: {
  location: InventoryLocation
  busy: boolean
  detailsId: string
  triggerRef: RefObject<HTMLButtonElement | null>
  onEdit: () => void
  onUpdate: LocationUpdate
}) {
  const t = useT()
  const reasonId = useId()
  // Choosing Edit moves focus into the opened name and code rows.
  const focusDetails = useRef(false)
  const transit = location.id === TRANSIT_LOCATION_ID
  const canMakeMain = !location.is_current && location.can_be_current
  if (transit && !canMakeMain) return null
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button
            ref={triggerRef}
            type="button"
            variant="ghost"
            size="icon"
            disabled={busy}
            aria-busy={busy || undefined}
            aria-label={t("settings.locations.actionsFor", {
              name: locationLabel(location),
            })}
          />
        }
      >
        {busy ? (
          <Spinner aria-hidden="true" />
        ) : (
          <HugeiconsIcon icon={MoreHorizontalIcon} aria-hidden="true" />
        )}
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="end"
        className="w-56"
        finalFocus={() => {
          if (!focusDetails.current) return true
          focusDetails.current = false
          return (
            document
              .getElementById(detailsId)
              ?.querySelector<HTMLElement>("input") ?? true
          )
        }}
      >
        {transit ? null : (
          <DropdownMenuItem
            onClick={() => {
              focusDetails.current = true
              onEdit()
            }}
          >
            <HugeiconsIcon icon={PencilEdit02Icon} aria-hidden="true" />
            {t("settings.locations.edit")}
          </DropdownMenuItem>
        )}
        {canMakeMain ? (
          <DropdownMenuItem
            onClick={() =>
              void onUpdate(
                location,
                { is_current: true },
                t("settings.locations.mainUpdated")
              )
            }
          >
            <HugeiconsIcon icon={Home01Icon} aria-hidden="true" />
            {t("settings.locations.makeMain")}
          </DropdownMenuItem>
        ) : null}
        {transit ? null : location.is_current ? (
          <DropdownMenuItem disabled aria-describedby={reasonId}>
            <HugeiconsIcon icon={UnavailableIcon} aria-hidden="true" />
            <span className="flex min-w-0 flex-col gap-1">
              <span>{t("settings.locations.deactivate")}</span>
              <span id={reasonId} className="text-xs font-normal text-wrap">
                {t("settings.locations.mainReason")}
              </span>
            </span>
          </DropdownMenuItem>
        ) : (
          <DropdownMenuItem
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
            <HugeiconsIcon
              icon={
                location.is_active ? UnavailableIcon : ArrowReloadHorizontalIcon
              }
              aria-hidden="true"
            />
            {location.is_active
              ? t("settings.locations.deactivate")
              : t("settings.locations.activate")}
          </DropdownMenuItem>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/**
 * One location: its icon, name and code, its status and, for people who
 * manage locations, the ⋯ menu. While editing, the name and code rows open
 * under it with a Done button that closes them.
 */
function LocationRow({
  location,
  canManage,
  busy,
  editing,
  onToggleEdit,
  onUpdate,
  onSaveDetails,
}: {
  location: InventoryLocation
  canManage: boolean
  busy: boolean
  editing: boolean
  onToggleEdit: () => void
  onUpdate: LocationUpdate
  onSaveDetails: (
    location: InventoryLocation,
    body: { code?: string; name?: string }
  ) => Promise<void>
}) {
  const t = useT()
  const trigger = useRef<HTMLButtonElement | null>(null)
  const detailsId = `location-${location.id}-details`
  const open = canManage && editing
  return (
    <SettingsListItem
      media={
        <SettingsListIcon>
          <HugeiconsIcon
            icon={
              location.id === TRANSIT_LOCATION_ID
                ? TruckDeliveryIcon
                : Location01Icon
            }
          />
        </SettingsListIcon>
      }
      title={<span dir="auto">{locationLabel(location)}</span>}
      description={
        <span className="font-mono text-xs" dir="ltr">
          {location.code}
        </span>
      }
      actions={
        <>
          <LocationBadge location={location} />
          {open ? (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              aria-expanded
              aria-controls={detailsId}
              onClick={() => {
                onToggleEdit()
                trigger.current?.focus()
              }}
            >
              {t("settings.locations.done")}
            </Button>
          ) : null}
          {canManage ? (
            <LocationMenu
              location={location}
              busy={busy}
              detailsId={detailsId}
              triggerRef={trigger}
              onEdit={onToggleEdit}
              onUpdate={onUpdate}
            />
          ) : null}
        </>
      }
      details={
        open ? (
          <LocationDetails
            location={location}
            id={detailsId}
            onSave={onSaveDetails}
          />
        ) : undefined
      }
    />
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
    <dl id={id} className={RECORD_ROWS}>
      <InlineField
        label={t("settings.locations.nameLabel")}
        // The seeded location reads "Main shop" until it is renamed.
        value={locationLabel(location)}
        editor={{ kind: "text", maxLength: NAME_INPUT_LIMIT }}
        canEdit
        validate={(value) => nameError(value, t)}
        onSave={(value) => onSave(location, { name: value.trim() })}
      />
      <InlineField
        label={t("settings.locations.codeLabel")}
        value={location.code}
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

  const updateLocation: LocationUpdate = async (location, body, success) => {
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
      <SettingsGroup title={t("settings.locations.byLocationTitle")}>
        <QueryGate
          isPending={locations.isPending}
          error={locations.error}
          errorTitle={t("settings.locations.unavailable")}
          recovery={errorMessage(locations.error)}
          onRetry={() => void locations.refetch()}
          isRetrying={locations.isFetching}
        >
          {locations.data?.length ? (
            <SettingsList aria-label={t("settings.locations.caption")}>
              {locations.data.map((row) => (
                <LocationRow
                  key={row.id}
                  location={row}
                  canManage={canManage}
                  busy={actionId === row.id}
                  editing={editingId === row.id}
                  onToggleEdit={() =>
                    setEditingId((current) =>
                      current === row.id ? null : row.id
                    )
                  }
                  onUpdate={updateLocation}
                  onSaveDetails={saveDetails}
                />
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
