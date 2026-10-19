import { useRetainedPostingGuard } from "@/components/command-palette/retained-posting-guard"
import { businessQueryKey } from "@/lib/session-runtime"
import { RecordPanel } from "@/components/ui/record-panel"
import { SectionTitle } from "@/components/workspace-heading"
import { useEffect, useRef, useState } from "react"
import { HugeiconsIcon } from "@hugeicons/react"
import {
  Calendar03Icon,
  CheckmarkCircle02Icon,
  DeliveryReturn01Icon,
  DeliveryTruck01Icon,
  Location01Icon,
  Note01Icon,
} from "@hugeicons/core-free-icons"
import { toast } from "sonner"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { useBusinessMutation as useMutation } from "@/lib/use-business-mutation"

import { WorkspaceToolbar } from "@/components/workspace-toolbar"
import { RegisterEmpty } from "@/features/money/register-parts"
import { FormSheet } from "@/components/form-sheet"
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty"
import { IconTile } from "@/components/icon-tile"
import {
  NotAdded,
  RecordRow,
  RecordSection,
  RecordSections,
} from "@/components/record-profile"
import { RegisterDisplayMenu } from "@/components/register-display-menu"
import { RegisterViewTabs } from "@/components/register-view-tabs"
import { Tabs } from "@/components/ui/tabs"
import { useRegisterTabs } from "@/lib/register-preferences"
import { PeriodField } from "@/components/period-field"
import { AppSelect } from "@/components/app-select"
import { QueryGate } from "@/components/query-state"
import { RecordsTable } from "@/components/records-table"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Button, buttonVariants } from "@/components/ui/button"
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { useAuth } from "@/lib/auth"
import { can } from "@/lib/permissions"
import {
  cancelTransfer,
  createTransfer,
  dispatchTransfer,
  fetchInventoryLocations,
  fetchTransfer,
  fetchTransfers,
  fetchVariants,
  fetchDevices,
  lossTransfer,
  receiveTransfer,
  returnTransfer,
} from "@/lib/api"
import { ApiRequestError, isDefiniteRejection } from "@/lib/http"
import { newIdempotencyKey } from "@/lib/idempotency"
import { keys, refreshAfterPosting } from "@/lib/query-keys"
import type { InventoryTransfer } from "@/lib/types"
import { UNCERTAIN_OUTCOME_MESSAGE } from "@/lib/plain-messages"
import { locationLabel } from "@/lib/location-label"
import { readSort, useRegisterColumns } from "@/lib/register-state"
import { registerFooter } from "@/components/records-table-notices"
import { useUrlSearchText } from "@/lib/use-url-search-text"
import { Link, useNavigate } from "@tanstack/react-router"
import {
  matchesSearch,
  sortRows,
  useInventorySearch,
} from "./inventory-register"
import { formatOccurredAt } from "./stock-movement-display"
import { TransferDraftSheet } from "./transfer-draft-sheet"
import type { CreateTransferCommand } from "./transfer-draft-model"
import { TransferStatus } from "./transfer-register"
import { transferColumns } from "./transfer-register-columns"
import {
  DEFAULT_TRANSFER_SORT,
  DEFAULT_TRANSFER_TABS,
  OPTIONAL_TRANSFER_COLUMNS,
  TRANSFER_COLUMN_IDS,
  TRANSFER_SORT_KEYS,
  TRANSFER_SORT_OPTIONS,
  TRANSFER_TABS_STORAGE_KEY,
  TRANSFER_VIEWS,
  inTransferView,
  transferRoute,
  type OptionalTransferColumn,
  type TransferColumn,
  type TransferSearch,
  type TransferSortKey,
  type TransferView,
} from "./transfer-register-model"

function requestErrorMessage(error: unknown, fallback: string) {
  if (error instanceof ApiRequestError) return error.message
  if (error instanceof Error) return error.message
  return fallback
}

const SECOND_LOCATION_REASON_ID = "transfer-second-location"
const SECOND_LOCATION_REASON = "Add a second location to move stock."

const LOSS_REASONS = [
  { value: "loss", label: "Loss" },
  { value: "damage", label: "Damage" },
  { value: "other", label: "Other (note required)" },
]

function remaining(line: {
  dispatched_quantity: string
  received_quantity: string
  returned_quantity: string
  lost_quantity: string
}) {
  const value =
    Number(line.dispatched_quantity) -
    Number(line.received_quantity) -
    Number(line.returned_quantity) -
    Number(line.lost_quantity)
  return value.toFixed(4)
}

type MovementCommand = {
  transferId: string
  uncertain: boolean
} & (
  | {
      action: "receive" | "return"
      payload: Parameters<typeof receiveTransfer>[1]
    }
  | { action: "loss"; payload: Parameters<typeof lossTransfer>[1] }
)

export function TransfersWorkspace({
  createRequested = false,
  search: routeSearch,
  onSearchChange: onRouteSearchChange,
}: {
  createRequested?: boolean
  /** The route's search params; without them the register keeps its own. */
  search?: TransferSearch
  onSearchChange?: (patch: Partial<TransferSearch>) => void
}) {
  const { user } = useAuth()
  const queryClient = useQueryClient()
  const [search, onSearchChange] = useInventorySearch(
    routeSearch,
    onRouteSearchChange
  )
  // The open transfer's sheet follows `transfer=<id>`.
  const selectedId = search.transfer ?? null
  const setSelectedId = (id: string | null) =>
    onSearchChange({ transfer: id ?? undefined })
  // A closing sheet keeps showing its transfer until it has slid away.
  const [shownId, setShownId] = useState(selectedId)
  if (selectedId && selectedId !== shownId) setShownId(selectedId)
  const view: TransferView = search.view ?? "all"
  const tabs = useRegisterTabs(
    TRANSFER_TABS_STORAGE_KEY,
    TRANSFER_VIEWS,
    DEFAULT_TRANSFER_TABS
  )
  const [searchText, setSearchText] = useUrlSearchText(search.q ?? "", (q) =>
    onSearchChange({ q })
  )
  const sort = readSort(search.sort, TRANSFER_SORT_KEYS, DEFAULT_TRANSFER_SORT)
  const setSort = (key: TransferSortKey, direction: "asc" | "desc") => {
    const next = `${key}_${direction}` as const
    onSearchChange({ sort: next === DEFAULT_TRANSFER_SORT ? undefined : next })
  }
  const registerColumns = useRegisterColumns<
    TransferColumn,
    OptionalTransferColumn
  >({
    storageKey: "kawave.transfers",
    ids: TRANSFER_COLUMN_IDS,
    optional: OPTIONAL_TRANSFER_COLUMNS,
    onSort: (key, direction) => {
      if (direction) setSort(key as TransferSortKey, direction)
      else onSearchChange({ sort: undefined })
    },
  })
  const [draftOpen, setDraftOpen] = useState(false)
  const navigate = useNavigate({ from: "/transfers" })
  // The phone dock's New transfer arrives as ?create=true.
  useEffect(() => {
    if (!createRequested) return
    let active = true
    queueMicrotask(() => {
      if (!active) return
      setDraftOpen(true)
      // Only the create flag leaves the URL; the register's view stays.
      void navigate({
        to: "/transfers",
        search: (previous) => ({ ...previous, create: undefined }),
        replace: true,
      })
    })
    return () => {
      active = false
    }
  }, [createRequested, navigate])
  const draftCommand = useRef<CreateTransferCommand | null>(null)
  const draftOutcomeUnknown = useRef(false)
  const movementCommand = useRef<MovementCommand | null>(null)
  const [draftUncertain, setDraftUncertain] = useState(false)
  const [movementUncertain, setMovementUncertain] = useState(false)
  const [retainedAction, setRetainedAction] = useState<
    MovementCommand["action"] | null
  >(null)
  useRetainedPostingGuard(
    () => draftCommand.current !== null || movementCommand.current !== null
  )
  const [legQty, setLegQty] = useState<Record<string, string>>({})
  // Idempotency keys persist per transfer + action until that action
  // succeeds. If a movement commits but its response is lost, retrying
  // unchanged inputs reuses the key and replays instead of double-posting.
  // Success clears the key, so the next attempt is a new operation.
  const [opKeys, setOpKeys] = useState<Record<string, string>>({})
  const opKey = (transferId: string, action: string, prefix: string) => {
    const slot = `${transferId}:${action}`
    const existing = opKeys[slot]
    if (existing) return existing
    const fresh = newIdempotencyKey(prefix)
    setOpKeys((current) =>
      current[slot] ? current : { ...current, [slot]: fresh }
    )
    return fresh
  }
  const clearOpKey = (transferId: string, action: string) =>
    setOpKeys((current) => {
      const slot = `${transferId}:${action}`
      if (!(slot in current)) return current
      const next = { ...current }
      delete next[slot]
      return next
    })
  const [lossPeriod, setLossPeriod] = useState("")
  const [lossReason, setLossReason] = useState("loss")
  const [lossNote, setLossNote] = useState("")
  // Draft errors show in the New transfer sheet; send, receive, return,
  // loss and discard errors show on the page beside the transfer detail.
  const [draftError, setDraftError] = useState<string | null>(null)
  const [actionError, setActionError] = useState<string | null>(null)

  const canUse = user?.role === "owner" || user?.role === "accountant"
  // Reading transfers follows the role; creating, sending, receiving and
  // returning them follow the per-person stock permission.
  const canManage = can(user, "stock_manage")
  const list = useQuery({
    queryKey: keys.transfers,
    queryFn: fetchTransfers,
    enabled: canUse,
  })
  const locations = useQuery({
    queryKey: keys.inventoryLocations,
    queryFn: fetchInventoryLocations,
    enabled: canUse,
  })
  const variants = useQuery({
    queryKey: keys.variants,
    queryFn: () => fetchVariants(),
    enabled: canUse,
  })
  const devices = useQuery({
    queryKey: businessQueryKey(["devices", "transfer-choices"]),
    queryFn: () => fetchDevices(),
    enabled: canUse,
  })
  const detail = useQuery({
    queryKey: keys.transfer(shownId ?? "none"),
    queryFn: () => fetchTransfer(shownId ?? ""),
    enabled: canUse && shownId !== null,
  })

  const invalidate = async (id?: string) => {
    await queryClient.invalidateQueries({ queryKey: keys.transfers })
    if (id) await queryClient.invalidateQueries({ queryKey: keys.transfer(id) })
  }

  // Dispatch, receive, return and loss move stock, so refresh everything stock
  // touches (including the device picker, which would otherwise show a
  // received device at its old location), not only the transfer registers.
  // The inventory prefix already covers the transfer list and detail.
  // The returned transfer is shown at once, so its actions match its new
  // status; the wider refresh is not awaited, so controls unlock meanwhile.
  const refreshAfterMovement = (transfer: InventoryTransfer, what: string) => {
    queryClient.setQueryData(keys.transfer(transfer.id), transfer)
    void refreshAfterPosting(queryClient).then((refreshed) => {
      if (!refreshed)
        toast.warning(`${what} Reload the page to see the latest details.`)
    })
  }

  const failDraft = (error: unknown, fallback: string) =>
    setDraftError(requestErrorMessage(error, fallback))
  const failAction = (error: unknown, fallback: string) =>
    setActionError(requestErrorMessage(error, fallback))
  const create = useMutation({
    mutationFn: async (command: CreateTransferCommand) => {
      const transfer = await createTransfer(command)
      if (!transfer?.id) throw new Error(UNCERTAIN_OUTCOME_MESSAGE)
      return transfer
    },
    onSuccess: async (transfer) => {
      draftCommand.current = null
      draftOutcomeUnknown.current = false
      setDraftUncertain(false)
      setDraftError(null)
      setDraftOpen(false)
      toast.success("Transfer saved.")
      setSelectedId(transfer.id)
      await invalidate(transfer.id)
    },
    onError: (error) => {
      const keepCommand =
        draftOutcomeUnknown.current || !isDefiniteRejection(error)
      draftOutcomeUnknown.current = keepCommand
      setDraftUncertain(keepCommand)
      if (!keepCommand) draftCommand.current = null
      failDraft(error, "Could not create transfer.")
    },
  })

  function submitDraft(build: () => CreateTransferCommand) {
    if (create.isPending || movementCommand.current) return
    setDraftError(null)
    try {
      const command = draftCommand.current ?? build()
      draftCommand.current = command
      create.mutate(command)
    } catch (error) {
      failDraft(error, "Check transfer details.")
    }
  }

  const legLines = (transfer: InventoryTransfer) =>
    transfer.lines.flatMap((line) => {
      const entered = (legQty[line.id] ?? "").trim()
      if (!entered) return []
      return [
        {
          variant_id: line.variant_id,
          device_id: line.device_id,
          quantity: entered,
        },
      ]
    })

  const dispatch = useMutation({
    mutationFn: (transfer: InventoryTransfer) =>
      dispatchTransfer(transfer.id, {
        idempotency_key: opKey(transfer.id, "dispatch", "tr-d"),
      }),
    onSuccess: (transfer) => {
      setActionError(null)
      clearOpKey(transfer.id, "dispatch")
      refreshAfterMovement(transfer, "Transfer sent.")
    },
    onError: (error) => failAction(error, "Could not send the transfer."),
  })
  const movement = useMutation({
    mutationFn: async (command: MovementCommand) => {
      const transfer =
        command.action === "loss"
          ? await lossTransfer(command.transferId, command.payload)
          : command.action === "receive"
            ? await receiveTransfer(command.transferId, command.payload)
            : await returnTransfer(command.transferId, command.payload)
      if (!transfer?.id) throw new Error(UNCERTAIN_OUTCOME_MESSAGE)
      return transfer
    },
    onSuccess: (transfer) => {
      movementCommand.current = null
      setMovementUncertain(false)
      setRetainedAction(null)
      setActionError(null)
      setLegQty({})
      refreshAfterMovement(transfer, "Transfer updated.")
    },
    onError: (error) => {
      const command = movementCommand.current
      const keepCommand =
        Boolean(command?.uncertain) || !isDefiniteRejection(error)
      if (command) command.uncertain = keepCommand
      if (!keepCommand) {
        movementCommand.current = null
        setRetainedAction(null)
      }
      setMovementUncertain(keepCommand)
      failAction(error, "Could not update the transfer.")
    },
  })

  function submitMovement(
    action: MovementCommand["action"],
    transfer: InventoryTransfer
  ) {
    if (movement.isPending || draftCommand.current || movementCommand.current)
      return
    const lines = legLines(transfer)
    if (lines.length === 0) {
      failAction(
        new Error("Enter a quantity for each line."),
        "Check the quantities."
      )
      return
    }
    if (
      action === "loss" &&
      (!lossPeriod || (lossReason === "other" && !lossNote.trim()))
    ) {
      failAction(
        new Error("Choose an open accounting period and add a note for Other."),
        "Check loss details."
      )
      return
    }
    const command: MovementCommand =
      action === "loss"
        ? {
            action,
            transferId: transfer.id,
            uncertain: false,
            payload: {
              idempotency_key: newIdempotencyKey("tr-l"),
              period_id: lossPeriod,
              reason_code: lossReason,
              note: lossNote.trim() || undefined,
              lines,
            },
          }
        : {
            action,
            transferId: transfer.id,
            uncertain: false,
            payload: {
              idempotency_key: newIdempotencyKey(
                action === "receive" ? "tr-r" : "tr-t"
              ),
              lines,
            },
          }
    movementCommand.current = command
    setRetainedAction(action)
    movement.mutate(command)
  }

  const cancel = useMutation({
    mutationFn: (transfer: InventoryTransfer) => cancelTransfer(transfer.id),
    onSuccess: async (transfer) => {
      setActionError(null)
      await invalidate(transfer.id)
    },
    onError: (error) => failAction(error, "Could not discard the draft."),
  })
  const postingLocked =
    create.isPending ||
    draftUncertain ||
    movement.isPending ||
    movementUncertain

  if (!canUse) {
    return (
      <Empty kind="read-only" className="min-h-64">
        <EmptyHeader>
          <EmptyTitle>Transfers are restricted</EmptyTitle>
          <EmptyDescription>
            Owner or accountant access is required. Cashiers have no transfer
            access.
          </EmptyDescription>
        </EmptyHeader>
      </Empty>
    )
  }

  const locationName = (id: string) => {
    const found = (locations.data ?? []).find((location) => location.id === id)
    return found ? locationLabel(found) : "Unknown location"
  }
  const itemName = (variantId: string) =>
    variants.data?.find((variant) => variant.id === variantId)?.name ??
    "Unknown item"
  const selectable = (locations.data ?? []).filter(
    (location) => location.id !== "loc_transit"
  )
  // A transfer needs two real locations; until then, point to Settings.
  const needsSecondLocation =
    locations.isSuccess &&
    selectable.filter((location) => location.is_active).length < 2
  const transfer = detail.data
  const settled =
    transfer?.status === "received" ||
    transfer?.status === "closed" ||
    transfer?.status === "cancelled"
  const openTransfer = (id: string) => {
    if (postingLocked) return
    setSelectedId(id)
    setLegQty({})
    setActionError(null)
  }
  const openView = (next: TransferView) =>
    onSearchChange({ view: next === "all" ? undefined : next })
  const allRows = list.data ?? []
  const filteredRows = allRows.filter(
    (row) =>
      inTransferView(view, row.status) &&
      (!search.location ||
        row.source_location_id === search.location ||
        row.dest_location_id === search.location) &&
      matchesSearch(searchText, [
        locationName(row.source_location_id),
        locationName(row.dest_location_id),
        row.note,
      ])
  )
  const rows = sortRows(filteredRows, sort.direction, (row) =>
    sort.key === "created"
      ? row.created_at
      : sort.key === "sent"
        ? row.dispatched_at
        : transferRoute(row, locationName)
  )
  const columnsById = transferColumns({
    locationName,
    onOpen: (row) => openTransfer(row.id),
    openDisabled: postingLocked,
  })
  const columns = registerColumns.shownIds.map((id) => columnsById[id])
  const filtered = Boolean(searchText.trim() || search.location)
  const clearFilters = () => {
    setSearchText("")
    onSearchChange({ q: undefined, location: undefined })
  }
  const locationOptions = selectable.map((location) => ({
    value: location.id,
    label: locationLabel(location),
  }))
  const chips = search.location
    ? [
        {
          key: "location",
          kind: "Location",
          label: locationName(search.location),
          clearLabel: "Clear location filter",
          onClear: () => onSearchChange({ location: undefined }),
        },
      ]
    : []
  const shownSummary = allRows.find((row) => row.id === shownId)
  const sheetRoute = transfer ?? shownSummary
  const sheetOpen = selectedId !== null

  // Send, receive, return, loss and discard errors show beside the open
  // transfer (in its sheet), or on the page when no transfer is open.
  const actionAlerts = (
    <>
      {actionError ? (
        <Alert variant="destructive">
          <AlertTitle>Transfer action failed</AlertTitle>
          <AlertDescription>{actionError}</AlertDescription>
        </Alert>
      ) : null}

      {(draftUncertain && !draftOpen) || movementUncertain ? (
        <Alert variant="warning">
          <AlertTitle>We couldn't confirm the transfer was saved</AlertTitle>
          <AlertDescription>
            Try again before leaving — it won't be saved twice.
            {retainedAction ? (
              <Button
                type="button"
                disabled={movement.isPending}
                onClick={() => {
                  if (movementCommand.current && !movement.isPending)
                    movement.mutate(movementCommand.current)
                }}
              >
                Retry {retainedAction}
              </Button>
            ) : null}
          </AlertDescription>
        </Alert>
      ) : null}
    </>
  )

  return (
    <Tabs
      value={view}
      onValueChange={(value) => openView(value as TransferView)}
      className="min-w-0"
    >
      <div className="flex min-w-0 flex-col gap-6">
        <WorkspaceToolbar
          title="Transfers"
          titleIcon={DeliveryReturn01Icon}
          viewRow
          view={
            <RegisterViewTabs
              label="Transfer views"
              views={TRANSFER_VIEWS}
              tabs={tabs.tabs}
              active={view}
              onOpen={openView}
              onAdd={tabs.add}
              onRemove={tabs.remove}
            />
          }
          search={{
            id: "transfer-search",
            label: "Search transfers",
            placeholder: "Find location or note",
            shortPlaceholder: "Search",
            value: searchText,
            onValueChange: setSearchText,
          }}
          actions={
            <RegisterDisplayMenu<TransferSortKey, OptionalTransferColumn>
              sortKey={sort.key}
              direction={sort.direction}
              options={TRANSFER_SORT_OPTIONS}
              onSortChange={setSort}
              columns={OPTIONAL_TRANSFER_COLUMNS}
              hiddenColumns={registerColumns.hidden}
              onToggleColumn={registerColumns.toggle}
            />
          }
          filters={{
            appliedCount: search.location ? 1 : 0,
            onClear: () => onSearchChange({ location: undefined }),
            children: (
              <FieldGroup>
                <Field>
                  <FieldLabel htmlFor="transfer-location-filter">
                    Location
                  </FieldLabel>
                  <AppSelect
                    id="transfer-location-filter"
                    placeholder="Any location"
                    clearLabel="Any location"
                    value={search.location ?? ""}
                    onChange={(value) =>
                      onSearchChange({ location: value || undefined })
                    }
                    options={locationOptions}
                  />
                </Field>
              </FieldGroup>
            ),
          }}
          chips={chips}
          moreLabel="More transfer actions"
          moreActions={[
            {
              label: "Manage locations",
              render: <Link to="/settings" search={{ section: "locations" }} />,
            },
          ]}
          primaryAction={
            canManage && locations.isSuccess
              ? {
                  label: "New transfer",
                  shortLabel: "New",
                  onClick: () => setDraftOpen(true),
                  disabled: needsSecondLocation,
                  describedBy: needsSecondLocation
                    ? SECOND_LOCATION_REASON_ID
                    : undefined,
                }
              : null
          }
        />

        {sheetOpen ? null : actionAlerts}

        {canManage ? (
          <TransferDraftSheet
            // A ?create=true open waits for locations, so a one-location shop
            // never sees the sheet flash open and vanish.
            open={draftOpen && locations.isSuccess && !needsSecondLocation}
            onOpenChange={(next) => {
              setDraftOpen(next)
              if (!next) setDraftError(null)
            }}
            locations={selectable}
            saving={create.isPending}
            uncertain={draftUncertain}
            blocked={movement.isPending || movementUncertain}
            error={draftError}
            onSave={submitDraft}
          />
        ) : null}

        <section
          aria-label="Transfers"
          className="flex min-w-0 flex-col gap-4 pt-4"
        >
          {needsSecondLocation && allRows.length > 0 ? (
            <p
              id={SECOND_LOCATION_REASON_ID}
              className="text-sm text-muted-foreground"
            >
              {SECOND_LOCATION_REASON}
            </p>
          ) : null}
          <QueryGate
            isPending={list.isPending}
            error={list.error}
            onRetry={() => list.refetch()}
            isRetrying={list.isFetching}
            errorTitle="Could not load transfers"
          >
            {needsSecondLocation && allRows.length === 0 ? (
              <Empty kind="nothing-yet" className="min-h-64">
                <EmptyHeader>
                  <EmptyMedia variant="icon">
                    <HugeiconsIcon
                      icon={DeliveryReturn01Icon}
                      aria-hidden="true"
                    />
                  </EmptyMedia>
                  <EmptyTitle
                    id={SECOND_LOCATION_REASON_ID}
                    role="heading"
                    aria-level={2}
                  >
                    {SECOND_LOCATION_REASON}
                  </EmptyTitle>
                </EmptyHeader>
                <EmptyContent>
                  <Link
                    to="/settings"
                    search={{ section: "locations" }}
                    className={buttonVariants({ variant: "outline" })}
                  >
                    Manage locations
                  </Link>
                </EmptyContent>
              </Empty>
            ) : rows.length === 0 ? (
              <RegisterEmpty
                icon={DeliveryReturn01Icon}
                title={
                  allRows.length === 0
                    ? "No transfers yet"
                    : filtered
                      ? "No matching transfers"
                      : view === "open"
                        ? "No open transfers"
                        : "No finished transfers yet"
                }
                description={
                  allRows.length === 0
                    ? "Draft a transfer between two active locations."
                    : filtered
                      ? "Try another location or note."
                      : view === "open"
                        ? "Drafts and transfers on their way appear here."
                        : "Received and discarded transfers appear here."
                }
                filtered={allRows.length > 0 && filtered}
                onClearFilters={clearFilters}
              />
            ) : (
              <RecordsTable
                density="register"
                dividers={false}
                rows={rows}
                columns={columns}
                caption="Transfers"
                emptyTitle="No transfers yet"
                emptyDescription="Draft a transfer between two active locations."
                onRowClick={(row) => openTransfer(row.id)}
                selectedRowId={selectedId ?? undefined}
                sort={sort}
                columnMenu={registerColumns.menu}
                columnFit
                pinFirstColumn
                footer={registerFooter(rows.length, {
                  one: "transfer",
                  many: "transfers",
                })}
              />
            )}
          </QueryGate>
        </section>

        <FormSheet
          open={sheetOpen}
          onOpenChange={(next) => {
            if (!next) setSelectedId(null)
          }}
          title={
            sheetRoute ? transferRoute(sheetRoute, locationName) : "Transfer"
          }
          headerLayout="record"
          titleLeading={
            <IconTile size="sm" className="size-8">
              <HugeiconsIcon
                icon={DeliveryReturn01Icon}
                aria-hidden="true"
                className="size-5"
              />
            </IconTile>
          }
          description="Transfer"
          size="profile"
          contentSizing="fill"
          mobileDrawerSize="tall"
          mobileClosePlacement="header"
          // An unconfirmed send, receive, return or loss holds the sheet open
          // for the identical retry, as it held every other transfer closed.
          pending={postingLocked}
          footer={null}
        >
          <div className="flex min-w-0 flex-col gap-6">
            {sheetOpen ? actionAlerts : null}
            {shownId ? (
              <QueryGate
                isPending={detail.isPending}
                error={detail.error}
                onRetry={() => detail.refetch()}
                isRetrying={detail.isFetching}
                errorTitle="Could not load transfer"
              >
                {transfer ? (
                  <RecordSections>
                    <RecordSection title="Details">
                      <RecordRow icon={Location01Icon} label="From">
                        {locationName(transfer.source_location_id)}
                      </RecordRow>
                      <RecordRow icon={Location01Icon} label="To">
                        {locationName(transfer.dest_location_id)}
                      </RecordRow>
                      <RecordRow icon={CheckmarkCircle02Icon} label="Status">
                        <TransferStatus status={transfer.status} />
                      </RecordRow>
                      <RecordRow icon={Note01Icon} label="Note">
                        {transfer.note.trim() ? transfer.note : <NotAdded />}
                      </RecordRow>
                      <RecordRow icon={Calendar03Icon} label="Created">
                        {formatOccurredAt(transfer.created_at)}
                      </RecordRow>
                      <RecordRow icon={DeliveryTruck01Icon} label="Sent">
                        {transfer.dispatched_at ? (
                          formatOccurredAt(transfer.dispatched_at)
                        ) : (
                          <NotAdded>Not sent yet</NotAdded>
                        )}
                      </RecordRow>
                      {transfer.completed_at ? (
                        <RecordRow
                          icon={CheckmarkCircle02Icon}
                          label="Finished"
                        >
                          {formatOccurredAt(transfer.completed_at)}
                        </RecordRow>
                      ) : null}
                    </RecordSection>
                    <section
                      aria-label="Items"
                      className="flex min-w-0 flex-col gap-4"
                    >
                      <SectionTitle size="sm" level={3}>
                        Items
                      </SectionTitle>
                      <div className="min-w-0 overflow-x-auto">
                        <RecordsTable
                          rows={transfer.lines}
                          caption="Transfer lines"
                          emptyTitle="No lines"
                          emptyDescription="This transfer has no lines."
                          columns={[
                            {
                              id: "line",
                              header: "Line",
                              wrap: true,
                              cell: (row) => (
                                <div>
                                  <p className="text-xs text-muted-foreground">
                                    {variants.data?.find(
                                      (variant) => variant.id === row.variant_id
                                    )?.name ?? "Unknown item"}
                                    {row.device_id
                                      ? ` · ${
                                          devices.data
                                            ?.find(
                                              (device) =>
                                                device.id === row.device_id
                                            )
                                            ?.identifiers.map(
                                              (identifier) => identifier.value
                                            )
                                            .join(" · ") || "Device"
                                        }`
                                      : ""}
                                  </p>
                                  <p>
                                    Asked for {row.requested_quantity} · Sent{" "}
                                    {row.dispatched_quantity} · Received{" "}
                                    {row.received_quantity} · Sent back{" "}
                                    {row.returned_quantity} · Lost{" "}
                                    {row.lost_quantity}
                                  </p>
                                </div>
                              ),
                            },
                            {
                              id: "action",
                              header:
                                transfer.status === "draft"
                                  ? "Quantity to send"
                                  : "Quantity",
                              width: "compact",
                              cell: (row) =>
                                settled ? (
                                  <span className="text-xs text-muted-foreground">
                                    Done
                                  </span>
                                ) : transfer.status === "draft" ? (
                                  <bdi dir="ltr">{row.requested_quantity}</bdi>
                                ) : (
                                  <Input
                                    disabled={postingLocked}
                                    aria-label={`Quantity to move for ${itemName(row.variant_id)}`}
                                    placeholder={remaining(row)}
                                    inputMode="decimal"
                                    value={legQty[row.id] ?? ""}
                                    onChange={(event) =>
                                      setLegQty((current) => ({
                                        ...current,
                                        [row.id]: event.target.value,
                                      }))
                                    }
                                  />
                                ),
                            },
                          ]}
                        />
                      </div>
                      {!settled ? (
                        <div className="grid gap-3">
                          {canManage && transfer.status === "draft" ? (
                            <p className="text-xs text-muted-foreground">
                              Sending takes every item, in full, out of the From
                              location. It stays on its way until it is
                              received.
                            </p>
                          ) : null}
                          {canManage ? (
                            <div className="flex flex-wrap gap-2">
                              {transfer.status === "draft" ? (
                                <>
                                  <Button
                                    type="button"
                                    onClick={() => dispatch.mutate(transfer)}
                                    disabled={
                                      dispatch.isPending || postingLocked
                                    }
                                  >
                                    {dispatch.isPending
                                      ? "Sending"
                                      : "Send transfer"}
                                  </Button>
                                  <Button
                                    type="button"
                                    variant="outline"
                                    onClick={() => cancel.mutate(transfer)}
                                    disabled={cancel.isPending || postingLocked}
                                  >
                                    Discard draft
                                  </Button>
                                </>
                              ) : (
                                <>
                                  <Button
                                    type="button"
                                    onClick={() =>
                                      submitMovement("receive", transfer)
                                    }
                                    disabled={postingLocked}
                                  >
                                    Receive
                                  </Button>
                                  <Button
                                    type="button"
                                    variant="outline"
                                    onClick={() =>
                                      submitMovement("return", transfer)
                                    }
                                    disabled={postingLocked}
                                  >
                                    Send the rest back
                                  </Button>
                                </>
                              )}
                            </div>
                          ) : null}
                          {user?.role === "owner" &&
                          transfer.status !== "draft" ? (
                            <RecordPanel
                              aria-label="Lost in transit"
                              render={<section />}
                              padding="sm"
                              spacing="compact"
                              className="grid"
                            >
                              <SectionTitle size="sm" level={4}>
                                Write off stock lost in transit (owner only)
                              </SectionTitle>
                              <fieldset
                                disabled={postingLocked}
                                className="grid gap-3 @2xl/form-sheet:grid-cols-3"
                              >
                                <PeriodField
                                  id="transfer-loss-period"
                                  value={lossPeriod}
                                  onChange={setLossPeriod}
                                />
                                <Field>
                                  <FieldLabel htmlFor="transfer-loss-reason">
                                    Reason
                                  </FieldLabel>
                                  <AppSelect
                                    id="transfer-loss-reason"
                                    value={lossReason}
                                    onChange={setLossReason}
                                    placeholder="Select reason"
                                    options={LOSS_REASONS}
                                  />
                                </Field>
                                <Field>
                                  <FieldLabel htmlFor="transfer-loss-note">
                                    Note
                                    {lossReason === "other"
                                      ? " (required)"
                                      : ""}
                                  </FieldLabel>
                                  <Input
                                    id="transfer-loss-note"
                                    value={lossNote}
                                    onChange={(event) =>
                                      setLossNote(event.target.value)
                                    }
                                    maxLength={500}
                                  />
                                </Field>
                              </fieldset>
                              <div>
                                <Button
                                  type="button"
                                  variant="destructive"
                                  onClick={() =>
                                    submitMovement("loss", transfer)
                                  }
                                  disabled={postingLocked}
                                >
                                  {movement.isPending
                                    ? "Saving"
                                    : "Write off lost stock"}
                                </Button>
                              </div>
                            </RecordPanel>
                          ) : null}
                        </div>
                      ) : (
                        <p className="text-xs text-muted-foreground">
                          {transfer.status === "cancelled"
                            ? "Draft discarded. No stock was moved."
                            : "Received transfers cannot change. To move stock back, create a new transfer from the other location."}
                        </p>
                      )}
                    </section>
                  </RecordSections>
                ) : null}
              </QueryGate>
            ) : null}
          </div>
        </FormSheet>
      </div>
    </Tabs>
  )
}
