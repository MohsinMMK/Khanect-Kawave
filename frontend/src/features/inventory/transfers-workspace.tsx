import { useRetainedPostingGuard } from "@/components/command-palette/retained-posting-guard"
import { businessQueryKey } from "@/lib/session-runtime"
import { useEffect, useRef, useState } from "react"
import { HugeiconsIcon } from "@hugeicons/react"
import { useRegisterDownload } from "@/hooks/use-register-download"
import { exportColumnsFromTable } from "@/lib/export-table"
import { DeliveryReturn01Icon } from "@hugeicons/core-free-icons"
import { toast } from "sonner"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { useBusinessMutation as useMutation } from "@/lib/use-business-mutation"

import { WorkspaceToolbar } from "@/components/workspace-toolbar"
import { RegisterEmpty } from "@/components/register-empty"
import {
  Empty,
  EmptyContent,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty"
import { RegisterDisplayMenu } from "@/components/register-display-menu"
import { RegisterViewTabs } from "@/components/register-view-tabs"
import { Tabs } from "@/components/ui/tabs"
import { useRegisterTabs } from "@/lib/register-preferences"
import { AppSelect } from "@/components/app-select"
import { errorMessage } from "@/components/form-utils"
import { PermissionAlert, QueryGate } from "@/components/query-state"
import { useInPlaceRecordPage } from "@/components/record-page-model"
import {
  useRecordAddMode,
  useSheetLayout,
} from "@/components/record-sheet-model"
import { RecordsTable } from "@/components/records-table"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Button, buttonVariants } from "@/components/ui/button"
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field"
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
import { isDefiniteRejection } from "@/lib/http"
import { newIdempotencyKey } from "@/lib/idempotency"
import { keys, refreshAfterPosting } from "@/lib/query-keys"
import type { InventoryTransfer } from "@/lib/types"
import { UNCERTAIN_OUTCOME_MESSAGE } from "@/lib/plain-messages"
import { locationLabel } from "@/lib/location-label"
import {
  pageOfRows,
  readSort,
  useRegisterColumns,
  useTablePagingState,
} from "@/lib/register-state"
import { useUrlSearchText } from "@/lib/use-url-search-text"
import { Link, useNavigate } from "@tanstack/react-router"
import {
  matchesSearch,
  sortRows,
  useInventorySearch,
} from "./inventory-register"
import { useVariantTitle } from "@/features/purchases/use-variant-title"
import { TransferDraftSheet } from "./transfer-draft-sheet"
import type { CreateTransferCommand } from "./transfer-draft-model"
import {
  TRANSFER_LAYOUT_STORAGE_KEY,
  TransferDetails,
  TransferItems,
  TransferSheet,
} from "./transfer-sheet"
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
import { TablePager } from "@/components/table-pager"

const SECOND_LOCATION_REASON_ID = "transfer-second-location"
const SECOND_LOCATION_REASON = "Add a second location to move stock."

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
  onSearchPush,
}: {
  createRequested?: boolean
  /** The route's search params; without them the register keeps its own. */
  search?: TransferSearch
  onSearchChange?: (patch: Partial<TransferSearch>) => void
  /** Opens a transfer's full page as a new history entry, so Back returns. */
  onSearchPush?: (patch: Partial<TransferSearch>) => void
}) {
  const { user } = useAuth()
  const queryClient = useQueryClient()
  const [search, onSearchChange] = useInventorySearch(
    routeSearch,
    onRouteSearchChange
  )
  const transferLayout = useSheetLayout(TRANSFER_LAYOUT_STORAGE_KEY, {
    onPhones: true,
  })
  const transferPage = useInPlaceRecordPage(search.transfer)
  // The open transfer's sheet follows `transfer=<id>`.
  const selectedId = search.transfer ?? null
  const setSelectedId = (id: string | null) =>
    onSearchChange({ transfer: id ?? undefined })
  // A closing sheet keeps showing its transfer until it has slid away.
  const { viewId: shownId } = useRecordAddMode({ recordId: search.transfer })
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
  const clearLossEntry = () => {
    setLossPeriod("")
    setLossReason("loss")
    setLossNote("")
  }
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
  // Item and device names are only read by an open transfer's lines.
  const variants = useQuery({
    queryKey: keys.variants,
    queryFn: () => fetchVariants(),
    enabled: canUse && shownId !== undefined,
  })
  const itemTitle = useVariantTitle(canUse && shownId !== undefined)
  const devices = useQuery({
    queryKey: businessQueryKey(["devices", "transfer-choices"]),
    queryFn: () => fetchDevices(),
    enabled: canUse && shownId !== undefined,
  })
  const detail = useQuery({
    queryKey: keys.transfer(shownId ?? "none"),
    queryFn: () => fetchTransfer(shownId ?? ""),
    enabled: canUse && shownId !== undefined,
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
    // A failed refresh turns the same toast into the warning, so the action
    // is announced once.
    const announced = toast.success(what)
    void refreshAfterPosting(queryClient).then((refreshed) => {
      if (!refreshed)
        toast.warning(`${what} Reload the page to see the latest details.`, {
          id: announced,
        })
    })
  }

  const failDraft = (error: unknown, fallback: string) =>
    setDraftError(errorMessage(error, fallback))
  const failAction = (error: unknown, fallback: string) =>
    setActionError(errorMessage(error, fallback))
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
    onSuccess: (transfer, command) => {
      if (command.action === "loss") clearLossEntry()
      movementCommand.current = null
      setMovementUncertain(false)
      setRetainedAction(null)
      setActionError(null)
      setLegQty({})
      refreshAfterMovement(
        transfer,
        command.action === "receive"
          ? "Stock received."
          : command.action === "return"
            ? "Stock sent back."
            : "Lost stock written off."
      )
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

  const pagingState = useTablePagingState({
    storageKey: "kawave.transfers",
    resetKey: `${view}|${searchText}|${search.location ?? ""}`,
  })
  // Declared before the permission check; the rows and columns it reads
  // exist by the time a download is chosen.
  const download = useRegisterDownload({
    name: "Transfers",
    columns: () => exportColumnsFromTable(columns),
    rows: () => rows,
    disabled: (list.data ?? []).length === 0,
  })
  if (!canUse) {
    return (
      <div className="flex min-w-0 flex-col gap-6">
        <WorkspaceToolbar title="Transfers" titleIcon={DeliveryReturn01Icon} />
        <PermissionAlert action="view transfers" />
      </div>
    )
  }

  const locationName = (id: string) => {
    const found = (locations.data ?? []).find((location) => location.id === id)
    return found ? locationLabel(found) : "Unknown location"
  }
  const itemName = (variantId: string) => {
    const variant = variants.data?.find((item) => item.id === variantId)
    if (variant) return itemTitle(variant)
    return variants.isPending ? "Item" : "Unknown item"
  }
  const deviceName = (deviceId: string) =>
    devices.data
      ?.find((device) => device.id === deviceId)
      ?.identifiers.map((identifier) => identifier.value)
      .join(" · ") || "Device"
  const selectable = (locations.data ?? []).filter(
    (location) => location.id !== "loc_transit"
  )
  // A transfer needs two real locations; until then, point to Settings.
  const needsSecondLocation =
    locations.isSuccess &&
    selectable.filter((location) => location.is_active).length < 2
  const transfer = detail.data
  const openTransfer = (id: string) => {
    if (postingLocked) return
    if (transferLayout.fullPage && onSearchPush) {
      transferPage.opened(id)
      onSearchPush({ transfer: id })
    } else setSelectedId(id)
    setLegQty({})
    clearLossEntry()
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
  const paging = pageOfRows(rows, pagingState)
  const { area: pagingArea } = paging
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
  const pageOpen = transferLayout.fullPage && sheetOpen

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
            Try again before going back — it won't be saved twice.
            {retainedAction ? (
              <Button
                type="button"
                disabled={movement.isPending}
                onClick={() => {
                  if (movementCommand.current && !movement.isPending)
                    movement.mutate(movementCommand.current)
                }}
              >
                Try again
              </Button>
            ) : null}
          </AlertDescription>
        </Alert>
      ) : null}
    </>
  )

  const closeTransfer = () => setSelectedId(null)
  // Typed quantities or a loss entry make closing the drawer ask first; an
  // unconfirmed movement is held by the lock instead.
  const transferDirty =
    !postingLocked &&
    Boolean(
      Object.values(legQty).some((value) => value.trim()) ||
      lossPeriod ||
      lossReason !== "loss" ||
      lossNote.trim()
    )
  const transferSheet = (
    <TransferSheet
      open={sheetOpen}
      onClose={closeTransfer}
      title={sheetRoute ? transferRoute(sheetRoute, locationName) : "Transfer"}
      locked={postingLocked}
      alerts={sheetOpen ? actionAlerts : null}
      shown={shownId !== undefined}
      detail={detail}
      details={
        transfer ? (
          <TransferDetails transfer={transfer} locationName={locationName} />
        ) : null
      }
      items={
        transfer ? (
          <TransferItems
            transfer={transfer}
            itemName={itemName}
            deviceName={deviceName}
            canManage={canManage}
            canWriteOff={user?.role === "owner"}
            locked={postingLocked}
            quantities={legQty}
            onQuantityChange={(lineId, value) =>
              setLegQty((current) => ({ ...current, [lineId]: value }))
            }
            sending={dispatch.isPending}
            onSend={() => dispatch.mutate(transfer)}
            discarding={cancel.isPending}
            onDiscard={() => cancel.mutate(transfer)}
            onReceive={() => submitMovement("receive", transfer)}
            onReturn={() => submitMovement("return", transfer)}
            loss={{
              period: lossPeriod,
              reason: lossReason,
              note: lossNote,
              onPeriodChange: setLossPeriod,
              onReasonChange: setLossReason,
              onNoteChange: setLossNote,
            }}
            writingOff={movement.isPending}
            onWriteOff={() => submitMovement("loss", transfer)}
          />
        ) : null
      }
      sheetLayout={transferLayout}
      presentation={pageOpen ? "page" : "drawer"}
      onBack={() => transferPage.back(closeTransfer)}
      dirty={transferDirty}
      onDiscard={() => {
        setLegQty({})
        clearLossEntry()
      }}
    />
  )

  return (
    <>
      {pageOpen ? transferSheet : null}
      <Tabs
        hidden={pageOpen}
        value={view}
        onValueChange={(value) => openView(value as TransferView)}
        className="min-w-0"
      >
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
            download,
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
                  // The reason renders once the list has loaded.
                  describedBy:
                    needsSecondLocation && list.isSuccess
                      ? SECOND_LOCATION_REASON_ID
                      : undefined,
                }
              : null
          }
        />
        <section
          ref={pagingArea}
          aria-label="Transfers"
          // 16px clear of the view row's rule, as the Customers register.
          className="flex min-w-0 flex-col gap-4 pt-4"
        >
          {sheetOpen ? null : actionAlerts}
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
              <Empty variant="page" kind="nothing-yet">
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
                rows={paging.rows}
                columns={columns}
                caption="Transfers"
                onRowClick={(row) => openTransfer(row.id)}
                selectedRowId={selectedId ?? undefined}
                sort={sort}
                columnMenu={registerColumns.menu}
                columnFit
                pinFirstColumn
                pager={<TablePager {...paging.pager} />}
              />
            )}
          </QueryGate>
        </section>
      </Tabs>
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
      {pageOpen ? null : transferSheet}
    </>
  )
}
