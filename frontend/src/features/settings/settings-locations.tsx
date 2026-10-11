import { useBusinessAction } from "@/lib/use-business-action"
import { RecordPanel } from "@/components/ui/record-panel"
import { Add01Icon } from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import { useQueryClient, type UseQueryResult } from "@tanstack/react-query"
import { useRef, useState } from "react"
import { toast } from "sonner"

import { FormSheet } from "@/components/form-sheet"
import { ErrorAlert, QueryGate } from "@/components/query-state"
import { RecordsTable } from "@/components/records-table"
import { StatusBadge } from "@/components/staff-status"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  Field,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
} from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Spinner } from "@/components/ui/spinner"
import { createInventoryLocation, patchInventoryLocation } from "@/lib/api"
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
  if (location.is_current) return <Badge>Main location</Badge>
  return (
    <span className="text-sm text-muted-foreground">
      {location.id === TRANSIT_LOCATION_ID
        ? "Stock on the way"
        : "Stock location"}
    </span>
  )
}

function codeError(value: string) {
  const code = value.trim().toUpperCase()
  if (!/^[A-Z0-9][A-Z0-9-]{1,23}$/.test(code)) {
    return "Use 2 to 24 letters, numbers, or hyphens."
  }
  return undefined
}

function nameError(value: string) {
  const name = value.trim()
  if (!name) return "Location name is required."
  if (name.length > 120) return "Location name must be 120 characters or fewer."
  return undefined
}

export function LocationsSection({
  locations,
  canManage,
}: {
  locations: UseQueryResult<InventoryLocation[], Error>
  canManage: boolean
}) {
  const businessAction = useBusinessAction()

  const [createOpen, setCreateOpen] = useState(false)
  const [stage, setStage] = useState<EditorStage>("edit")
  const [name, setName] = useState("")
  const [code, setCode] = useState("")
  const [pending, setPending] = useState(false)
  const [requestError, setRequestError] = useState<string | null>(null)
  const [actionId, setActionId] = useState<string | null>(null)
  const nameRef = useRef<HTMLInputElement>(null)
  const reviewRef = useRef<HTMLHeadingElement>(null)
  const queryClient = useQueryClient()
  const validationError = nameError(name) ?? codeError(code)

  function resetDraft() {
    setName("")
    setCode("")
    setStage("edit")
    setRequestError(null)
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

  return (
    <section
      className="flex min-w-0 flex-col gap-4"
      aria-labelledby="locations-heading"
    >
      <SectionHeader
        id="locations-heading"
        title="Locations"
        description="The places where you keep stock."
        action={
          canManage ? (
            <Button type="button" onClick={() => setCreateOpen(true)}>
              <HugeiconsIcon icon={Add01Icon} data-icon="inline-start" />
              Add location
            </Button>
          ) : undefined
        }
      />
      <Alert>
        <AlertTitle>Stock by location</AlertTitle>
        <AlertDescription>
          Move stock between active locations. Stock on the way is counted
          separately until it arrives or is sent back.
        </AlertDescription>
      </Alert>
      {!canManage ? (
        <SettingsPermissionNotice>
          Cashiers can view locations. Owners and accountants can create or
          manage them.
        </SettingsPermissionNotice>
      ) : null}
      {requestError ? (
        <ErrorAlert
          error={new Error(requestError)}
          title="Location was not changed"
        />
      ) : null}
      <QueryGate
        isPending={locations.isPending}
        error={locations.error}
        errorTitle="Locations are unavailable"
        recovery={errorMessage(locations.error)}
        onRetry={() => void locations.refetch()}
        isRetrying={locations.isFetching}
      >
        <RecordPanel>
          <RecordsTable
            rows={locations.data ?? []}
            caption="Stock locations"
            emptyTitle="No locations available"
            emptyDescription="Try again before you move or count stock."
            columns={[
              {
                id: "name",
                header: "Location",
                cell: (row) => (
                  <div className="flex min-w-0 flex-col gap-1">
                    <span className="font-medium">{locationLabel(row)}</span>
                    {/* Phones fold Type and Status into this cell. */}
                    <span className="flex flex-wrap items-center gap-2 md:hidden">
                      <LocationType location={row} />
                      <StatusBadge
                        value={row.is_active ? "active" : "inactive"}
                      />
                    </span>
                  </div>
                ),
              },
              {
                id: "code",
                header: "Code",
                hideOnMobile: true,
                cell: (row) => (
                  <span className="font-mono text-xs text-muted-foreground">
                    {row.code}
                  </span>
                ),
              },
              {
                id: "context",
                header: "Type",
                hideOnMobile: true,
                cell: (row) => <LocationType location={row} />,
              },
              {
                id: "status",
                header: "Status",
                kind: "status",
                hideOnMobile: true,
                cell: (row) => (
                  <StatusBadge value={row.is_active ? "active" : "inactive"} />
                ),
              },
            ]}
            rowActions={
              canManage
                ? (row) => (
                    <div className="flex flex-wrap justify-end gap-2">
                      {!row.is_current && row.can_be_current ? (
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          disabled={actionId === row.id}
                          onClick={() =>
                            void updateLocation(
                              row,
                              { is_current: true },
                              "Main location updated"
                            )
                          }
                        >
                          {actionId === row.id ? <Spinner /> : null}
                          Make main location
                        </Button>
                      ) : null}
                      {row.id === TRANSIT_LOCATION_ID ? null : (
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          disabled={row.is_current || actionId === row.id}
                          aria-describedby={
                            row.is_current
                              ? `location-${row.id}-main-reason`
                              : undefined
                          }
                          onClick={() =>
                            void updateLocation(
                              row,
                              { is_active: !row.is_active },
                              row.is_active
                                ? "Location deactivated"
                                : "Location activated"
                            )
                          }
                        >
                          {row.is_active ? "Deactivate" : "Activate"}
                        </Button>
                      )}
                      {row.is_current ? (
                        <p
                          id={`location-${row.id}-main-reason`}
                          className="w-full text-end text-xs text-muted-foreground"
                        >
                          Make another location main before you deactivate this
                          one.
                        </p>
                      ) : null}
                    </div>
                  )
                : undefined
            }
          />
        </RecordPanel>
      </QueryGate>
      <FormSheet
        open={createOpen}
        onOpenChange={setCreateOpen}
        title={
          stage === "edit"
            ? "Add location"
            : stage === "review"
              ? "Review location"
              : "Location added"
        }
        description={
          stage === "success"
            ? "The location list is up to date."
            : `Step ${stage === "edit" ? 1 : 2} of 2`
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
                Cancel
              </Button>
              <Button
                type="button"
                disabled={Boolean(validationError)}
                onClick={() => setStage("review")}
              >
                Review location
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
                    toast.success("Location added")
                  } catch (error) {
                    setRequestError(errorMessage(error))
                  } finally {
                    setPending(false)
                  }
                }}
              >
                {pending ? <Spinner data-icon="inline-start" /> : null}
                Add location
              </Button>
            </>
          ) : (
            <Button type="button" onClick={() => setCreateOpen(false)}>
              Done
            </Button>
          )
        }
      >
        {stage === "edit" ? (
          <FieldGroup>
            <Field>
              <FieldLabel htmlFor="location-name">Location name</FieldLabel>
              <Input
                ref={nameRef}
                id="location-name"
                value={name}
                maxLength={121}
                onChange={(event) => setName(event.target.value)}
              />
              <FieldError>{nameError(name)}</FieldError>
            </Field>
            <Field>
              <FieldLabel htmlFor="location-code">Location code</FieldLabel>
              <Input
                id="location-code"
                value={code}
                maxLength={24}
                autoCapitalize="characters"
                onChange={(event) => setCode(event.target.value.toUpperCase())}
              />
              <FieldDescription>
                A short code of 2–24 characters, such as DOHA-2.
              </FieldDescription>
              <FieldError>{codeError(code)}</FieldError>
            </Field>
          </FieldGroup>
        ) : stage === "review" ? (
          <div className="flex flex-col gap-4">
            <h3
              ref={reviewRef}
              tabIndex={-1}
              className="font-heading text-lg font-semibold outline-none"
            >
              Confirm the empty location
            </h3>
            <ComparisonRows
              rows={[
                { label: "Name", saved: "New", proposed: name.trim() },
                {
                  label: "Code",
                  saved: "New",
                  proposed: code.trim().toUpperCase(),
                },
                {
                  label: "Stock",
                  saved: "No stock",
                  proposed: "Empty stock location",
                },
              ]}
            />
            {requestError ? (
              <ErrorAlert
                error={new Error(requestError)}
                title="Location was not added"
              />
            ) : null}
          </div>
        ) : (
          <SuccessMessage
            title="Location added"
            description="This location is ready to use for stock transfers."
          />
        )}
      </FormSheet>
    </section>
  )
}
