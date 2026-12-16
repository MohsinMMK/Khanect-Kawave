import { useRetainedPostingGuard } from "@/components/command-palette/retained-posting-guard"
import { useEffect, useMemo, useRef, useState } from "react"
import {
  DeliveryReturn01Icon,
  Location01Icon,
} from "@hugeicons/core-free-icons"
import { toast } from "@/lib/toast"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { useBusinessMutation as useMutation } from "@/lib/use-business-mutation"

import { DatabaseRegisterPage } from "@/components/database/database-register-page"
import type { DatabaseLegacyLink } from "@/components/database/use-database-register-page"
import { errorMessage } from "@/components/form-utils"
import { HeldByAddress } from "@/components/held-by-address"
import { useRecordAddMode } from "@/components/record-sheet-model"
import { DiscardChangesDialog } from "@/components/leave-guard-dialog"
import { UnsavedLeaveGuard } from "@/components/unsaved-leave-guard"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Button, buttonVariants } from "@/components/ui/button"
import { useAuth } from "@/lib/auth"
import { can } from "@/lib/permissions"
import {
  cancelTransfer,
  createTransfer,
  dispatchTransfer,
  fetchTransfer,
  fetchTransfers,
  fetchVariants,
  lossTransfer,
  receiveTransfer,
  returnTransfer,
} from "@/lib/api"
import { isDefiniteRejection } from "@/lib/http"
import { newIdempotencyKey } from "@/lib/idempotency"
import { keys, refreshAfterPosting } from "@/lib/query-keys"
import type { InventoryTransfer, TransferSummary } from "@/lib/types"
import { UNCERTAIN_OUTCOME_MESSAGE } from "@/lib/plain-messages"
import { useDeviceLabels } from "@/lib/use-device-labels"
import { Link, useNavigate } from "@tanstack/react-router"
import { type TransferSearch, useInventorySearch } from "./inventory-search"
import { useVariantTitle } from "@/features/purchases/use-variant-title"
import { useInventoryLocations } from "./inventory-locations"
import { TransferDraftSheet } from "./transfer-draft-sheet"
import type { CreateTransferCommand } from "./transfer-draft-model"
import {
  DEFAULT_TRANSFER_VIEWS,
  TRANSFER_VIEWS_STORAGE_KEY,
  transferColumns,
  transferFace,
  transferFilters,
  transferGroups,
  transferInView,
  transferRowLabel,
  transferSearchText,
} from "./transfer-database"
import {
  TRANSFER_LAYOUT_STORAGE_KEY,
  TransferItems,
  TransferSheet,
} from "./transfer-sheet"

const SECOND_LOCATION_REASON = "Add a second location to move stock."

const transferRowId = (row: TransferSummary) => row.id

/**
 * Older links carry the tab, location and sort: the Open or Done tab and
 * the location open once, and all three leave the URL.
 */
const TRANSFER_LEGACY_LINKS: readonly DatabaseLegacyLink<TransferSearch>[] = [
  {
    when: (search) => Boolean(search.view || search.location || search.sort),
    view: (view, search) =>
      (search.view === "open" || search.view === "done") &&
      view.id === search.view,
    filters: (search): Record<string, string[]> =>
      search.location ? { location: [search.location] } : {},
    drop: { view: undefined, location: undefined, sort: undefined },
  },
]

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
  // The open transfer's sheet follows `transfer=<id>`.
  const selectedId = search.transfer ?? null
  const setSelectedId = (id: string | null) =>
    onSearchChange({ transfer: id ?? undefined })
  // A closing sheet keeps showing its transfer until it has slid away.
  const { viewId: shownId } = useRecordAddMode({ recordId: search.transfer })
  const [draftOpen, setDraftOpen] = useState(false)
  const [confirmClose, setConfirmClose] = useState(false)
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
  const locations = useInventoryLocations(canUse)
  const { name: locationName, options: locationOptions, selectable } = locations
  const columns = useMemo(() => transferColumns(locationName), [locationName])
  const filters = useMemo(
    () => transferFilters(locationOptions),
    [locationOptions]
  )
  const groups = useMemo(() => transferGroups(), [])
  // Item and device names are only read by an open transfer's lines.
  const variants = useQuery({
    queryKey: keys.variants,
    queryFn: () => fetchVariants(),
    enabled: canUse && shownId !== undefined,
  })
  const itemTitle = useVariantTitle(canUse && shownId !== undefined)
  const detail = useQuery({
    queryKey: keys.transfer(shownId ?? "none"),
    queryFn: () => fetchTransfer(shownId ?? ""),
    enabled: canUse && shownId !== undefined,
  })
  // The open transfer's devices are named by IMEI or serial, looked up by
  // id, so a line is named however many devices the shop has.
  const { deviceLabel: deviceName } = useDeviceLabels(
    detail.data?.lines.map((line) => line.device_id) ?? [],
    canUse && shownId !== undefined
  )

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

  const allRows = list.data ?? []

  const itemName = (variantId: string) => {
    const variant = variants.data?.find((item) => item.id === variantId)
    if (variant) return itemTitle(variant)
    return variants.isPending ? "Item" : "Unknown item"
  }
  // A transfer needs two real locations; until then, point to Settings.
  const needsSecondLocation =
    locations.query.isSuccess &&
    selectable.filter((location) => location.is_active).length < 2
  const transfer = detail.data
  const sheetOpen = selectedId !== null
  // What was typed belongs to the transfer it was typed for: however that one
  // is left (Close, another row, browser Back, a link), it starts empty next
  // time. A movement being posted keeps its values for Try again.
  const [typedFor, setTypedFor] = useState(selectedId)
  if (typedFor !== selectedId && !postingLocked) {
    setTypedFor(selectedId)
    setLegQty({})
    clearLossEntry()
  }
  // While a movement posts or its outcome is unknown, another transfer cannot
  // open; closing still works.
  const guardTransfer =
    (write: (patch: Partial<TransferSearch>) => void) =>
    (patch: Partial<TransferSearch>) => {
      const next = patch.transfer
      if (next !== undefined && next !== search.transfer) {
        if (postingLocked) return
        setActionError(null)
      }
      write(patch)
    }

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
            {draftUncertain && !draftOpen && draftError ? (
              // Closing the sheet cleared its error, so this is why the
              // last try from the page was refused.
              <span className="block">{draftError}</span>
            ) : null}
            {draftUncertain && !draftOpen ? (
              // The New transfer sheet may close while its save is
              // unconfirmed; the page keeps the request and resends it.
              <Button
                type="button"
                disabled={create.isPending}
                onClick={() => {
                  if (draftCommand.current && !create.isPending)
                    create.mutate(draftCommand.current)
                }}
              >
                Try again
              </Button>
            ) : retainedAction ? (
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
  // Typed quantities or a loss entry make closing the peek ask first; an
  // unconfirmed movement is held by the lock instead.
  const transferDirty =
    !postingLocked &&
    Boolean(
      Object.values(legQty).some((value) => value.trim()) ||
      lossPeriod ||
      lossReason !== "loss" ||
      lossNote.trim()
    )
  const requestClose = () => {
    if (transferDirty) setConfirmClose(true)
    else closeTransfer()
  }

  return (
    <DatabaseRegisterPage
      definition={{
        title: "Transfers",
        icon: DeliveryReturn01Icon,
        moreLabel: "More transfer actions",
        noun: ["transfer", "transfers"],
        views: {
          storageKey: TRANSFER_VIEWS_STORAGE_KEY,
          defaults: DEFAULT_TRANSFER_VIEWS,
          firstGroup: "status",
        },
        columns,
        filters,
        groups,
        rowId: transferRowId,
        rowLabel: (row) => transferRowLabel(row, locationName),
        face: (row) => transferFace(row, locationName),
        rowMuted: (row) => row.status === "cancelled",
        search: {
          label: "Search transfers",
          placeholder: "Find location or note",
        },
        source: {
          kind: "client",
          rows: list.data,
          status: list,
          // The API sends newest first; the engine sorts, filters and searches.
          match: transferInView,
          searchText: (row) => transferSearchText(row, locationName),
        },
        empty: {
          icon: DeliveryReturn01Icon,
          // A view's own filters are the view; the search narrows it.
          words: ({ searched, view }) => {
            if (needsSecondLocation && allRows.length === 0)
              return {
                title: SECOND_LOCATION_REASON,
                filtered: false,
                action: (
                  <Link
                    to="/settings"
                    search={{ section: "locations" }}
                    className={buttonVariants({ variant: "outline" })}
                  >
                    Manage locations
                  </Link>
                ),
              }
            const statusFilter = view.filters.status ?? []
            if (allRows.length === 0)
              return {
                title: "No transfers yet",
                description: "Draft a transfer between two active locations.",
                filtered: false,
              }
            if (searched)
              return {
                title: "No matching transfers",
                description: "Try another location or note.",
                filtered: true,
              }
            return statusFilter.includes("draft")
              ? {
                  title: "No open transfers",
                  description: "Drafts and transfers on their way appear here.",
                  filtered: false,
                }
              : statusFilter.length > 0
                ? {
                    title: "No finished transfers yet",
                    description:
                      "Received and discarded transfers appear here.",
                    filtered: false,
                  }
                : {
                    title: "No transfers here",
                    description: "Transfers matching this view appear here.",
                    filtered: false,
                  }
          },
        },
        loadError: {
          title: "Could not load transfers",
          recovery: "Check the connection and try again.",
        },
      }}
      // The create flag is handled above, so it opens the draft sheet.
      url={{
        search: { ...search, create: undefined },
        onChange: guardTransfer(onSearchChange),
        onPush: onSearchPush ? guardTransfer(onSearchPush) : undefined,
      }}
      access={{ allowed: canUse, action: "view transfers" }}
      legacy={TRANSFER_LEGACY_LINKS}
      record={{
        key: "transfer",
        layoutStorageKey: TRANSFER_LAYOUT_STORAGE_KEY,
        fullPage: "in-place",
        render: (slot) => (
          <TransferSheet
            transferId={slot.id}
            row={slot.row ?? allRows.find((row) => row.id === slot.id)}
            locationName={locationName}
            onClose={requestClose}
            locked={postingLocked}
            alerts={sheetOpen ? actionAlerts : null}
            detail={detail}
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
            sheetLayout={slot.sheetLayout}
            presentation={slot.presentation}
            // Typed quantities or a loss entry ask before the page goes.
            onBack={() =>
              transferDirty ? setConfirmClose(true) : slot.onBack()
            }
            ids={slot.ids}
            onSwitch={slot.onSwitch}
          />
        ),
      }}
      newRecord={{
        // A transfer needs two active locations; until then New is left
        // out and the reason shows instead.
        allowed: canManage && locations.query.isSuccess && !needsSecondLocation,
        label: "New transfer",
        start: () => setDraftOpen(true),
        inLanes: false,
        saved: "Transfer saved.",
      }}
      moreActions={[
        {
          label: "Manage locations",
          icon: Location01Icon,
          render: <Link to="/settings" search={{ section: "locations" }} />,
        },
      ]}
    >
      {sheetOpen ? null : actionAlerts}
      {needsSecondLocation && allRows.length > 0 ? (
        <p className="text-sm text-muted-foreground">
          {SECOND_LOCATION_REASON}
        </p>
      ) : null}
      {canManage ? (
        <TransferDraftSheet
          // A ?create=true open waits for locations, so a one-location shop
          // never sees the sheet flash open and vanish.
          open={draftOpen && locations.query.isSuccess && !needsSecondLocation}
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
      <DiscardChangesDialog
        open={confirmClose}
        description="The quantities or loss details you typed are not saved. Closing now discards them."
        onKeepEditing={() => setConfirmClose(false)}
        onDiscard={() => {
          setConfirmClose(false)
          setLegQty({})
          clearLossEntry()
          closeTransfer()
        }}
      />
      {/* The open transfer (side peek or full page) asks as its Close does
          when another row, browser Back or a link takes it away. */}
      {sheetOpen && transferDirty ? (
        <HeldByAddress keys={["transfer"]}>
          <UnsavedLeaveGuard unsaved replaceable isDiscarded={() => false} />
        </HeldByAddress>
      ) : null}
    </DatabaseRegisterPage>
  )
}
