import { useEffect, useLayoutEffect, useRef, useState } from "react"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { Link, useNavigate } from "@tanstack/react-router"
import { toast } from "sonner"
import { HugeiconsIcon } from "@hugeicons/react"
import {
  CheckListIcon,
  Clock01Icon,
  Location01Icon,
  Note01Icon,
  Task01Icon,
  TaskEdit01Icon,
} from "@hugeicons/core-free-icons"

import { AppSelect } from "@/components/app-select"
import { FormSheet } from "@/components/form-sheet"
import { MoneyText } from "@/components/money-text"
import { PostingDateRows } from "@/components/posting-date-row"
import { ErrorAlert, QueryGate } from "@/components/query-state"
import {
  RecordFieldRow,
  RecordFieldSection,
  RecordRow,
  RecordSection,
  RecordSections,
} from "@/components/record-profile"
import { RecordsTable } from "@/components/records-table"
import { RegisterDisplayMenu } from "@/components/register-display-menu"
import { RegisterViewTabs } from "@/components/register-view-tabs"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import { Avatar, AvatarFallback } from "@/components/ui/avatar"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty"
import { Field, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Spinner } from "@/components/ui/spinner"
import { Tabs } from "@/components/ui/tabs"
import { SectionTitle } from "@/components/workspace-heading"
import { WorkspaceToolbar } from "@/components/workspace-toolbar"
import { displayQuantity } from "@/features/sales-documents/display-quantity"
import {
  approveStocktake,
  createStocktake,
  fetchDevices,
  fetchInventoryLocations,
  fetchOpenPeriods,
  fetchStocktake,
  fetchStocktakes,
  rebaseStocktake,
  recordStocktakeCounts,
} from "@/lib/api"
import { useAuth } from "@/lib/auth"
import { ApiRequestError, isDefiniteRejection } from "@/lib/http"
import { newIdempotencyKey } from "@/lib/idempotency"
import { locationLabel } from "@/lib/location-label"
import { can } from "@/lib/permissions"
import { utcToQatarWall } from "@/lib/qatar"
import { keys, refreshAfterPosting } from "@/lib/query-keys"
import { useRegisterTabs } from "@/lib/register-preferences"
import { businessQueryKey } from "@/lib/session-runtime"
import type {
  StocktakeLine,
  StocktakeSession,
  StocktakeSummary,
} from "@/lib/types"
import { useBusinessMutation as useMutation } from "@/lib/use-business-mutation"
import { useDefaultPeriod } from "@/lib/use-default-period"
import { useTransactionDate } from "@/lib/use-transaction-date"
import { readSort, useRegisterColumns } from "@/lib/register-state"
import { registerFooter } from "@/components/records-table-notices"
import { useUrlSearchText } from "@/lib/use-url-search-text"
import {
  EMPTY_EXTRA_STOCK_COST,
  type ExtraStockCost,
  type ExtraStockItem,
} from "./extra-stock-cost"
import { ExtraStockCostEditor } from "./extra-stock-cost-editor"
import {
  matchesSearch,
  sortRows,
  useInventorySearch,
} from "./inventory-register"
import { ShortageLotEditor, type ShortageLotRow } from "./shortage-lot-editor"
import { formatOccurredAt } from "./stock-movement-display"
import {
  STOCKTAKE_LAYOUT_STORAGE_KEY,
  StocktakeSheet,
} from "./stocktake-browser"
import { useInPlaceRecordPage } from "@/components/record-page-model"
import { useSheetLayout } from "@/components/record-sheet-model"
import { StocktakeStatus } from "./stocktake-register"
import { stocktakeColumns } from "./stocktake-register-columns"
import {
  DEFAULT_STOCKTAKE_SORT,
  DEFAULT_STOCKTAKE_TABS,
  inStocktakeView,
  OPTIONAL_STOCKTAKE_COLUMNS,
  STOCKTAKE_COLUMN_IDS,
  STOCKTAKE_SORT_KEYS,
  STOCKTAKE_SORT_OPTIONS,
  STOCKTAKE_TABS_STORAGE_KEY,
  STOCKTAKE_VIEWS,
  stocktakeName,
  stocktakeState,
  type OptionalStocktakeColumn,
  type StocktakeColumn,
  type StocktakeSearch,
  type StocktakeSortKey,
  type StocktakeView,
} from "./stocktake-register-model"
import { isStocktakeApproved, sessionLocation } from "./stocktake-state"

function requestErrorMessage(error: unknown, fallback: string) {
  if (error instanceof ApiRequestError) return error.message
  if (error instanceof Error) return error.message
  return fallback
}

const REASON_OPTIONS = [
  { value: "count_correction", label: "Counted stock was wrong" },
  { value: "damage", label: "Damage" },
  { value: "loss", label: "Loss" },
  { value: "found_stock", label: "Found stock" },
  { value: "other", label: "Other (note required)" },
]

/** The register's status filter, by the state its dot shows. */
const STATUS_OPTIONS = [
  { value: "Draft", label: "Draft" },
  { value: "Out of date", label: "Out of date" },
  { value: "Applied", label: "Applied" },
]

function reasonLabel(code: string) {
  return (
    REASON_OPTIONS.find((option) => option.value === code)?.label.replace(
      " (note required)",
      ""
    ) ?? "Other"
  )
}

function hasDifference(value: string | null) {
  const text = (value ?? "").trim().replace(/^[+-]/, "")
  return text !== "" && /[1-9]/.test(text)
}

/** Counted lines and differences shown before the owner applies a count. */
function countSummary(session: StocktakeSession) {
  const counted = session.lines.filter(
    (line) => line.counted_quantity !== null
  ).length
  const differing = session.lines.filter((line) =>
    hasDifference(line.variance_quantity)
  )
  const short = differing.filter((line) =>
    (line.variance_quantity ?? "").trim().startsWith("-")
  ).length
  return {
    counted,
    total: session.lines.length,
    differing: differing.length,
    short,
    extra: differing.length - short,
  }
}

function lineItemName(line: StocktakeLine) {
  return line.variant_name !== line.product_name
    ? `${line.product_name} · ${line.variant_name}`
    : line.product_name
}

/**
 * Items counted above what was expected, once each, in count order. Only
 * quantity lines take a cost: the server never costs an extra device, which
 * must be received with its IMEI or serial number instead.
 */
function extraStockItems(session: StocktakeSession): ExtraStockItem[] {
  const items = new Map<string, ExtraStockItem>()
  for (const line of session.lines) {
    if (items.has(line.variant_id)) continue
    if (line.tracking_mode !== "quantity" || line.device_id !== null) continue
    if (!(Number((line.variance_quantity ?? "").trim()) > 0)) continue
    items.set(line.variant_id, {
      variantId: line.variant_id,
      name: lineItemName(line),
    })
  }
  return [...items.values()]
}

function CountCell({
  session,
  lineKey,
  initial,
  disabled,
  onChange,
}: {
  session: StocktakeSession
  lineKey: string
  initial: string
  disabled: boolean
  onChange: (key: string, value: string) => void
}) {
  return (
    <Input
      key={`${session.id}~${session.version}~${lineKey}`}
      aria-label={`Counted quantity for ${lineKey}`}
      defaultValue={initial}
      disabled={disabled}
      inputMode="decimal"
      onChange={(event) => onChange(lineKey, event.target.value)}
      data-session-version={session.version}
    />
  )
}

function CountAvatar() {
  return (
    <Avatar>
      <AvatarFallback>
        <HugeiconsIcon icon={Task01Icon} aria-hidden="true" />
      </AvatarFallback>
    </Avatar>
  )
}

export function StocktakesWorkspace({
  createRequested = false,
  search: searchProp,
  onSearchChange: onSearchChangeProp,
  onSearchPush,
}: {
  createRequested?: boolean
  /** The register's view, search and sort, kept in the URL by the route. */
  search?: StocktakeSearch
  onSearchChange?: (patch: Partial<StocktakeSearch>) => void
  /** Opens a count's full page as a new history entry, so Back returns. */
  onSearchPush?: (patch: Partial<StocktakeSearch>) => void
}) {
  const { user } = useAuth()
  // Reading counts follows the role; starting, counting and refreshing a
  // count follow the per-person stock permission.
  const canManage = can(user, "stock_manage")
  const isOwner = user?.role === "owner"
  const navigate = useNavigate({ from: "/stocktakes" })
  const queryClient = useQueryClient()
  const [selectedId, setSelectedId] = useState<string | null>(null)
  // The selected count for mutation callbacks that settle after the
  // operator may have moved on. It follows `selectedId` at commit, so the
  // register's row handlers never touch the ref while rendering.
  const selectedIdRef = useRef<string | null>(null)
  useLayoutEffect(() => {
    selectedIdRef.current = selectedId
  }, [selectedId])
  // The count itself, as its own record sheet over the register.
  const [editorOpen, setEditorOpen] = useState(false)
  const [createOpen, setCreateOpen] = useState(false)
  // The selected count's record sheet; counting itself opens the editor.
  const [sheetOpen, setSheetOpen] = useState(false)
  const [search, onSearchChange] = useInventorySearch(
    searchProp,
    onSearchChangeProp
  )
  const stocktakeLayout = useSheetLayout(STOCKTAKE_LAYOUT_STORAGE_KEY, {
    onPhones: true,
  })
  const stocktakePage = useInPlaceRecordPage(search.stocktake)
  const view: StocktakeView = search.view ?? "all"
  const tabs = useRegisterTabs(
    STOCKTAKE_TABS_STORAGE_KEY,
    STOCKTAKE_VIEWS,
    DEFAULT_STOCKTAKE_TABS
  )
  const [searchText, setSearchText] = useUrlSearchText(search.q ?? "", (q) =>
    onSearchChange({ q })
  )
  const locationFilter = search.location ?? ""
  const statusFilter = search.status ?? ""
  const setLocationFilter = (value: string) =>
    onSearchChange({ location: value || undefined })
  const setStatusFilter = (value: string) =>
    onSearchChange({ status: value || undefined })
  const sort = readSort(
    search.sort,
    STOCKTAKE_SORT_KEYS,
    DEFAULT_STOCKTAKE_SORT
  )
  const setSort = (key: StocktakeSortKey, direction: "asc" | "desc") => {
    const next = `${key}_${direction}` as const
    onSearchChange({ sort: next === DEFAULT_STOCKTAKE_SORT ? undefined : next })
  }
  const registerColumns = useRegisterColumns<
    StocktakeColumn,
    OptionalStocktakeColumn
  >({
    storageKey: "kawave.stocktakes",
    ids: STOCKTAKE_COLUMN_IDS,
    optional: OPTIONAL_STOCKTAKE_COLUMNS,
    onSort: (key, direction) => {
      if (direction) setSort(key as StocktakeSortKey, direction)
      else onSearchChange({ sort: undefined })
    },
  })
  const [note, setNote] = useState("")
  const [counts, setCounts] = useState<Record<string, string>>({})
  const [rebaseConfirmation, setRebaseConfirmation] =
    useState<StocktakeSession | null>(null)
  const [recountConfirmed, setRecountConfirmed] = useState(false)
  const [formError, setFormError] = useState<string | null>(null)
  const [applyAttempted, setApplyAttempted] = useState(false)
  useEffect(() => {
    if (!createRequested || !canManage) return
    let active = true
    queueMicrotask(() => {
      if (!active) return
      setFormError(null)
      setCreateOpen(true)
      // Only the create flag leaves the URL; the register's view stays.
      void navigate({
        to: "/stocktakes",
        search: (previous) => ({ ...previous, create: undefined }),
        replace: true,
      })
    })
    return () => {
      active = false
    }
  }, [canManage, createRequested, navigate])
  const [approveReason, setApproveReason] = useState("count_correction")
  const [approveNote, setApproveNote] = useState("")
  const [approvePeriod, setApprovePeriod] = useState("")
  // Applying posts at today's Qatar date, so the single open period
  // containing today is chosen for the owner (still changeable).
  const [today] = useState(() => utcToQatarWall(new Date()).slice(0, 10))
  // A count applies at today's date: no workflow, so the date row reads
  // Today and stays fixed while the period follows it.
  const applyDate = useTransactionDate(approvePeriod, {})
  const [extraStockCosts, setExtraStockCosts] = useState<
    Record<string, ExtraStockCost>
  >({})
  const [shortageLots, setShortageLots] = useState<
    Record<string, ShortageLotRow[]>
  >({})
  // Version the originating snapshot for dirty edits and confirmation. A
  // background refetch (reconnect, remote operator) must never silently
  // attach old edits to a new version and bypass optimistic protection.
  const [editVersion, setEditVersion] = useState<number | null>(null)

  const sessions = useQuery({
    queryKey: keys.stocktakes,
    queryFn: fetchStocktakes,
    enabled: user?.role !== "cashier",
  })
  const openPeriods = useQuery({
    queryKey: keys.openPeriods,
    queryFn: fetchOpenPeriods,
    enabled: isOwner,
  })
  const locations = useQuery({
    queryKey: keys.inventoryLocations,
    queryFn: fetchInventoryLocations,
    enabled: user?.role !== "cashier",
  })
  const currentLocation = locations.data?.find(
    (location) => location.is_current
  )
  const previewId = selectedId
  const detail = useQuery({
    queryKey: keys.stocktake(previewId ?? "none"),
    queryFn: () => fetchStocktake(previewId ?? ""),
    enabled: user?.role !== "cashier" && previewId !== null,
  })
  const hasDeviceLines =
    detail.data?.lines.some((line) => line.device_id !== null) ?? false
  const devices = useQuery({
    queryKey: businessQueryKey(["devices", "stocktake-lines"]),
    queryFn: () => fetchDevices(),
    enabled: user?.role !== "cashier" && hasDeviceLines,
  })
  const deviceLabel = (deviceId: string) => {
    const device = devices.data?.find((candidate) => candidate.id === deviceId)
    if (!device) return "Device"
    return (
      device.identifiers.map((identifier) => identifier.value).join(" · ") ||
      "No IMEI or serial number"
    )
  }

  const invalidate = async (id?: string) => {
    await queryClient.invalidateQueries({ queryKey: keys.stocktakes })
    if (id)
      await queryClient.invalidateQueries({ queryKey: keys.stocktake(id) })
  }

  const create = useMutation({
    mutationFn: () => createStocktake({ note: note.trim() || undefined }),
    onSuccess: async (session) => {
      setFormError(null)
      setNote("")
      setCreateOpen(false)
      toast.success("Stock count started.")
      // Point the ref at the new count now, before the awaited refresh,
      // rather than waiting for the commit.
      selectedIdRef.current = session.id
      openSession(session.id)
      setEditorOpen(true)
      onSearchChange({ stocktake: session.id })
      await invalidate(session.id)
    },
    onError: (error) =>
      setFormError(
        requestErrorMessage(error, "Could not start the stock count.")
      ),
  })
  const saveCounts = useMutation({
    mutationFn: (session: StocktakeSession) => {
      // Refuse to attach edits made against an older snapshot to this
      // version. The operator must reconcile after a remote update.
      if (editVersion !== null && editVersion !== session.version) {
        throw new Error(
          `This draft changed while you were editing. Check the updated counts and enter yours again before saving.`
        )
      }
      // Submit only explicitly entered counts. Untouched rows stay uncounted;
      // never synthesize zero counts or explicit recount confirmation.
      const lines = session.lines.flatMap((line) => {
        const edited = counts[`${line.variant_id}~${line.device_id ?? ""}`]
        if (edited === undefined) return []
        const entered = edited.trim()
        if (!entered) {
          throw new Error("Enter a count for every edited row before saving.")
        }
        return [
          {
            variant_id: line.variant_id,
            device_id: line.device_id,
            counted_quantity: entered,
          },
        ]
      })
      if (lines.length === 0) {
        throw new Error("Enter at least one count before saving.")
      }
      return recordStocktakeCounts(session.id, {
        expected_version: session.version,
        recount_confirmed: effectiveConfirmed,
        lines,
      })
    },
    onSuccess: async (session) => {
      if (selectedIdRef.current !== session.id) {
        await invalidate(session.id)
        return
      }
      setFormError(null)
      setCounts({})
      setRecountConfirmed(false)
      setEditVersion(null)
      await invalidate(session.id)
    },
    onError: (error, session) => {
      if (selectedIdRef.current === session.id) {
        setFormError(requestErrorMessage(error, "Could not save counts."))
      }
    },
  })
  const rebase = useMutation({
    mutationFn: (session: StocktakeSession) =>
      rebaseStocktake(session.id, { expected_version: session.version }),
    onSuccess: async (session) => {
      if (selectedIdRef.current !== session.id) {
        await invalidate(session.id)
        return
      }
      setFormError(null)
      setCounts({})
      setRecountConfirmed(false)
      setEditVersion(null)
      await invalidate(session.id)
    },
    onError: (error, session) => {
      if (selectedIdRef.current === session.id) {
        setFormError(requestErrorMessage(error, "Could not refresh the count."))
      }
    },
  })
  const approveAttempt = useRef<{
    sessionId: string
    version: number
    fingerprint: string
    key: string
  } | null>(null)
  const approve = useMutation({
    mutationFn: (session: StocktakeSession) => {
      if (approvalBlocked) {
        throw new Error(
          "Save counts and check the updated differences before applying."
        )
      }
      if (!approvePeriod) {
        throw new Error("Choose an open accounting period before applying.")
      }
      const extraItems = extraStockItems(session)
      const extraVariants = new Set(extraItems.map((item) => item.variantId))
      for (const item of extraItems) {
        const entry = extraStockCosts[item.variantId] ?? EMPTY_EXTRA_STOCK_COST
        const hasFacts =
          entry.supplier_lot_code.trim() !== "" ||
          entry.expiry_date.trim() !== "" ||
          entry.supplier_id.trim() !== ""
        if (hasFacts && !entry.unit_cost.trim()) {
          throw new Error(
            `Enter the cost of each extra ${item.name}, or clear its batch number, expiry date and supplier.`
          )
        }
      }
      const surplus_costs = session.lines.flatMap((line) => {
        if (!extraVariants.has(line.variant_id)) return []
        const entry = extraStockCosts[line.variant_id] ?? EMPTY_EXTRA_STOCK_COST
        const unit_cost = entry.unit_cost.trim()
        if (!unit_cost) return []
        // Batch facts are required for extra stock on batch-tracked items.
        return [
          {
            variant_id: line.variant_id,
            unit_cost,
            supplier_lot_code: entry.supplier_lot_code.trim() || null,
            expiry_date: entry.expiry_date.trim() || null,
            supplier_id: entry.supplier_id.trim() || null,
          },
        ]
      })
      const shortagePayload: {
        variant_id: string
        lot_id?: string | null
        quantity: string
      }[] = []
      for (const line of session.lines) {
        const variance = (line.variance_quantity ?? "").trim()
        if (!variance.startsWith("-")) continue
        const rows = (shortageLots[line.variant_id] ?? []).filter(
          (row) => row.lot_id.trim() !== "" || row.quantity.trim() !== ""
        )
        if (rows.length === 0) continue
        for (const row of rows) {
          if (!row.quantity.trim()) {
            throw new Error(
              `Enter a quantity for each short batch of ${lineItemName(line)}.`
            )
          }
        }
        const shortage = -Number(variance)
        const allocated = rows.reduce(
          (sum, row) => sum + Number(row.quantity.trim()),
          0
        )
        if (Math.abs(allocated - shortage) > 1e-9) {
          throw new Error(
            `Short batches of ${lineItemName(line)} must add up to the missing quantity (${String(shortage)}).`
          )
        }
        for (const row of rows) {
          shortagePayload.push({
            variant_id: line.variant_id,
            lot_id: row.lot_id.trim() || null,
            quantity: row.quantity.trim(),
          })
        }
      }
      const body = {
        expected_version: session.version,
        period_id: approvePeriod,
        reason_code: approveReason,
        note: approveNote.trim() || undefined,
        surplus_costs: surplus_costs.length > 0 ? surplus_costs : undefined,
        shortage_lots: shortagePayload.length > 0 ? shortagePayload : undefined,
      }
      // A lost response must be retried with the same key so the server
      // replays the approval instead of reporting a stale version. The key
      // belongs to this session, version and request; it changes only when
      // one of them does.
      const fingerprint = JSON.stringify(body)
      const held = approveAttempt.current
      const idempotency_key =
        held &&
        held.sessionId === session.id &&
        held.version === session.version &&
        held.fingerprint === fingerprint
          ? held.key
          : newIdempotencyKey("stk-approve")
      approveAttempt.current = {
        sessionId: session.id,
        version: session.version,
        fingerprint,
        key: idempotency_key,
      }
      return approveStocktake(session.id, { ...body, idempotency_key })
    },
    onSuccess: (session) => {
      approveAttempt.current = null
      // Show the applied count at once so Apply count cannot be pressed on
      // the old version while everything else refreshes.
      queryClient.setQueryData(keys.stocktake(session.id), session)
      // Stock, ledger and reports changed, not only the stocktake itself.
      // Not awaited, so controls unlock while the screens refresh.
      void refreshAfterPosting(queryClient).then((refreshed) => {
        if (refreshed) toast.success("Stock count applied.")
        else
          toast.warning(
            "Stock count applied. Reload the page to see the latest details."
          )
      })
      if (selectedIdRef.current !== session.id) return
      setFormError(null)
      setApplyAttempted(false)
      setCounts({})
      setRecountConfirmed(false)
      setExtraStockCosts({})
      setShortageLots({})
      setEditVersion(null)
    },
    onError: (error, session) => {
      // Only a definite rejection proves nothing was posted, so only it
      // releases the key. After an unknown outcome the next attempt resends it.
      if (isDefiniteRejection(error)) approveAttempt.current = null
      // Another approval, or the lost one, may already have changed the
      // session; show its current state.
      void invalidate(session.id)
      if (selectedIdRef.current === session.id) {
        setFormError(
          requestErrorMessage(error, "Could not apply the stock count.")
        )
      }
    },
  })

  const stampEditVersion = () => {
    const current = detail.data?.version
    if (current !== undefined) {
      setEditVersion((previous) => previous ?? current)
    }
  }

  const updateCount = (key: string, value: string) => {
    stampEditVersion()
    setCounts((current) => ({ ...current, [key]: value }))
  }

  const openSession = (id: string) => {
    // Same snapshot keeps its uncontrolled inputs; keep dirty edits with them.
    if (id === selectedId) return
    setSelectedId(id)
    setRebaseConfirmation(null)
    setCounts({})
    setRecountConfirmed(false)
    setFormError(null)
    setApplyAttempted(false)
    setEditVersion(null)
    setApproveReason("count_correction")
    setApproveNote("")
    setApprovePeriod("")
    resetPeriodDefault()
    setExtraStockCosts({})
    setShortageLots({})
  }

  const showEditor = (id: string) => {
    openSession(id)
    setSheetOpen(false)
    setEditorOpen(true)
  }

  const session = detail.data
  const approved = session ? isStocktakeApproved(session) : false
  const {
    markTouched: markPeriodTouched,
    reset: resetPeriodDefault,
    isDefault: periodIsDefault,
  } = useDefaultPeriod({
    periods: openPeriods.data,
    effectiveDate: today,
    value: approvePeriod,
    onChange: setApprovePeriod,
    // After an unconfirmed apply, keep the chosen period so a retry
    // resends the identical request.
    locked:
      approve.isPending ||
      (approve.isError && !isDefiniteRejection(approve.error)),
  })
  const summary = session ? countSummary(session) : null

  // A remotely updated snapshot revokes pending confirmation. Dirty counts
  // stay visible for review but cannot save until reconciled. Derived during
  // render so no effect is needed.
  const versionMismatch =
    editVersion !== null &&
    session !== undefined &&
    session.version !== editVersion
  const effectiveConfirmed = versionMismatch ? false : recountConfirmed
  const approvalBlocked =
    Object.keys(counts).length > 0 ||
    versionMismatch ||
    saveCounts.isPending ||
    rebase.isPending ||
    detail.isFetching ||
    detail.isError
  // Why Apply count is unavailable, in the order staff can fix it.
  const applyBlockedReason = !session
    ? null
    : session.stale
      ? "Refresh the count and count again before applying."
      : approvalBlocked
        ? "Save counts and check the updated differences before applying."
        : summary?.counted === 0
          ? "Count at least one item and save before applying."
          : !approvePeriod
            ? "Choose an accounting period before applying."
            : approveReason === "other" && !approveNote.trim()
              ? "Add a note for the Other reason before applying."
              : null

  const openView = (next: StocktakeView) =>
    onSearchChange({ view: next === "all" ? undefined : next })
  const openCount = (id: string) => {
    openSession(id)
    setSheetOpen(true)
    if (stocktakeLayout.fullPage && onSearchPush) {
      stocktakePage.opened(id)
      onSearchPush({ stocktake: id })
    } else onSearchChange({ stocktake: id })
  }
  const closeCount = () => {
    setSheetOpen(false)
    onSearchChange({ stocktake: undefined })
  }
  // `stocktake=` changed from outside (a refresh, a shared link or Back)
  // opens that count's sheet; clearing it closes the sheet and the count.
  // Opens from this page set the count first, so only the value is noted.
  // Adjusted during render, so no effect is needed.
  const urlCount = search.stocktake
  const [seenUrlCount, setSeenUrlCount] = useState<string | undefined>()
  if (urlCount !== seenUrlCount) {
    setSeenUrlCount(urlCount)
    if (!urlCount) {
      setSheetOpen(false)
      setEditorOpen(false)
    } else {
      if (urlCount !== selectedId) openSession(urlCount)
      if (!editorOpen) setSheetOpen(true)
    }
  }
  const startCreate = () => {
    setFormError(null)
    setCreateOpen(true)
  }
  const allRows = sessions.data ?? []
  const filteredRows = allRows.filter(
    (row) =>
      inStocktakeView(view, row) &&
      (!locationFilter || row.location_id === locationFilter) &&
      (!statusFilter || stocktakeState(row).label === statusFilter) &&
      matchesSearch(searchText, [
        row.note,
        row.location_name,
        row.location_code,
      ])
  )
  const rows = sortRows(filteredRows, sort.direction, (row) =>
    sort.key === "updated"
      ? row.updated_at
      : sort.key === "started"
        ? row.snapshot_at
        : stocktakeName(row)
  )
  const columnsById = stocktakeColumns({
    onOpen: (row: StocktakeSummary) => openCount(row.id),
  })
  const columns = registerColumns.shownIds.map((id) => columnsById[id])
  const locationOptions = (locations.data ?? [])
    .filter((location) => location.id !== "loc_transit")
    .map((location) => ({
      value: location.id,
      label: locationLabel(location),
    }))
  const locationFilterName =
    locationOptions.find((option) => option.value === locationFilter)?.label ??
    "Unknown location"
  const filtered = Boolean(searchText.trim() || locationFilter || statusFilter)
  const clearFilters = () => {
    setSearchText("")
    setLocationFilter("")
    setStatusFilter("")
  }
  const chips = [
    ...(locationFilter
      ? [
          {
            key: "location",
            kind: "Location",
            label: locationFilterName,
            clearLabel: "Clear location filter",
            onClear: () => setLocationFilter(""),
          },
        ]
      : []),
    ...(statusFilter
      ? [
          {
            key: "status",
            kind: "Status",
            label: statusFilter,
            clearLabel: "Clear status filter",
            onClear: () => setStatusFilter(""),
          },
        ]
      : []),
  ]
  const editing = selectedId !== null && editorOpen
  const editable = canManage && !approved
  const countsDirty = Object.keys(counts).length > 0
  // The recount check stays with a draft; an applied count has none.
  const showRecount = session !== undefined && !approved
  const currentLocationName = currentLocation
    ? locationLabel(currentLocation)
    : "This shop"

  if (user?.role === "cashier") {
    return (
      <Empty kind="read-only" className="min-h-64">
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <HugeiconsIcon icon={Task01Icon} aria-hidden="true" />
          </EmptyMedia>
          <EmptyTitle>Stock counts are restricted</EmptyTitle>
          <EmptyDescription>
            Owner or accountant access is required. Cashiers have no stock count
            access.
          </EmptyDescription>
        </EmptyHeader>
      </Empty>
    )
  }

  const countFooterText = !session
    ? null
    : approved
      ? summary
        ? `${summary.counted} of ${summary.total} counted · Applied`
        : "Applied"
      : isOwner && applyBlockedReason
        ? applyBlockedReason
        : summary
          ? `${summary.counted} of ${summary.total} counted${
              summary.differing > 0
                ? ` · ${summary.short} short, ${summary.extra} extra`
                : ""
            }${isOwner ? " · Applying changes stock and can't be undone." : ""}`
          : null

  const pageOpen = stocktakeLayout.fullPage && sheetOpen && selectedId !== null
  const stocktakeSheet = (
    <StocktakeSheet
      open={sheetOpen && selectedId !== null}
      onClose={closeCount}
      summary={allRows.find((row) => row.id === selectedId) ?? null}
      session={detail.data ?? null}
      pending={detail.isPending}
      error={detail.error}
      onRetry={() => void detail.refetch()}
      onContinue={() => {
        if (selectedId) showEditor(selectedId)
      }}
      canCount={canManage}
      deviceLabel={deviceLabel}
      sheetLayout={stocktakeLayout}
      presentation={pageOpen ? "page" : "drawer"}
      onBack={() => stocktakePage.back(closeCount)}
    />
  )

  return (
    <>
      {pageOpen ? stocktakeSheet : null}
      <Tabs
        hidden={pageOpen}
        value={view}
        onValueChange={(value) => openView(value as StocktakeView)}
        className="min-w-0"
      >
        <div className="flex min-w-0 flex-col gap-6">
          <WorkspaceToolbar
            title="Stock counts"
            titleIcon={Task01Icon}
            viewRow
            view={
              <RegisterViewTabs
                label="Stock count views"
                views={STOCKTAKE_VIEWS}
                tabs={tabs.tabs}
                active={view}
                onOpen={openView}
                onAdd={tabs.add}
                onRemove={tabs.remove}
              />
            }
            search={{
              id: "stocktake-search",
              label: "Search stock counts",
              placeholder: "Find note or location",
              shortPlaceholder: "Search",
              value: searchText,
              onValueChange: setSearchText,
            }}
            actions={
              <RegisterDisplayMenu<StocktakeSortKey, OptionalStocktakeColumn>
                sortKey={sort.key}
                direction={sort.direction}
                options={STOCKTAKE_SORT_OPTIONS}
                onSortChange={setSort}
                columns={OPTIONAL_STOCKTAKE_COLUMNS}
                hiddenColumns={registerColumns.hidden}
                onToggleColumn={registerColumns.toggle}
              />
            }
            filters={{
              appliedCount: (locationFilter ? 1 : 0) + (statusFilter ? 1 : 0),
              onClear: () => {
                setLocationFilter("")
                setStatusFilter("")
              },
              children: (
                <>
                  <Field>
                    <FieldLabel htmlFor="stocktake-location-filter">
                      Location
                    </FieldLabel>
                    <AppSelect
                      id="stocktake-location-filter"
                      placeholder="Any location"
                      clearLabel="Any location"
                      value={locationFilter}
                      onChange={setLocationFilter}
                      options={locationOptions}
                    />
                  </Field>
                  <Field>
                    <FieldLabel htmlFor="stocktake-status-filter">
                      Status
                    </FieldLabel>
                    <AppSelect
                      id="stocktake-status-filter"
                      placeholder="Any status"
                      clearLabel="Any status"
                      value={statusFilter}
                      onChange={setStatusFilter}
                      options={STATUS_OPTIONS}
                    />
                  </Field>
                </>
              ),
            }}
            chips={chips}
            moreLabel="More stock count actions"
            moreActions={[
              {
                label: "Stock history",
                render: <Link to="/stock-movements" />,
              },
              ...(isOwner
                ? [
                    {
                      label: "New stock correction",
                      render: (
                        <Link to="/adjustments" search={{ create: true }} />
                      ),
                    },
                  ]
                : []),
            ]}
            primaryAction={
              canManage
                ? {
                    label: "Start count",
                    shortLabel: "Start",
                    onClick: startCreate,
                  }
                : null
            }
          />

          <AlertDialog
            open={rebaseConfirmation !== null}
            onOpenChange={(open) => {
              if (!open) setRebaseConfirmation(null)
            }}
          >
            <AlertDialogContent>
              <AlertDialogHeader>
                <AlertDialogTitle>
                  Discard unsaved counts and refresh?
                </AlertDialogTitle>
                <AlertDialogDescription>
                  Refreshing the count discards the counts you have typed but
                  not saved. Saved counts are kept, but you must check them and
                  count again before saving.
                </AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel>Keep editing</AlertDialogCancel>
                <AlertDialogAction
                  onClick={() => {
                    const confirmedSession = rebaseConfirmation
                    setRebaseConfirmation(null)
                    if (
                      confirmedSession &&
                      selectedIdRef.current === confirmedSession.id
                    ) {
                      rebase.mutate(confirmedSession)
                    }
                  }}
                >
                  Discard unsaved counts and refresh
                </AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>

          <FormSheet
            open={createOpen}
            onOpenChange={setCreateOpen}
            title="Start stock count"
            headerLayout="record"
            titleLeading={<CountAvatar />}
            size="profile"
            contentSizing="fill"
            mobileDrawerSize="tall"
            mobileClosePlacement="header"
            footerDensity="band"
            pending={create.isPending}
            form={{
              onSubmit: (event) => {
                event.preventDefault()
                if (!create.isPending) create.mutate()
              },
              noValidate: true,
            }}
            footer={
              <div className="flex w-full flex-wrap items-center justify-between gap-2">
                <span className="min-w-0 truncate text-sm text-muted-foreground">
                  No stock changes yet
                </span>
                <Button type="submit" disabled={create.isPending}>
                  {create.isPending ? "Starting…" : "Start count"}
                </Button>
              </div>
            }
          >
            <RecordSections>
              <RecordFieldSection title="Stock count">
                <RecordFieldRow
                  icon={Location01Icon}
                  label="Location"
                  htmlFor="stocktake-location"
                  labelWidth="wide"
                >
                  <output
                    id="stocktake-location"
                    className="flex min-h-9 items-center"
                  >
                    {currentLocationName}
                  </output>
                </RecordFieldRow>
                <RecordFieldRow
                  icon={Note01Icon}
                  label="Note"
                  htmlFor="stocktake-note"
                  labelWidth="wide"
                >
                  <Input
                    id="stocktake-note"
                    value={note}
                    disabled={create.isPending}
                    onChange={(event) => setNote(event.target.value)}
                    placeholder="e.g. End-of-week counter check"
                    maxLength={500}
                  />
                </RecordFieldRow>
              </RecordFieldSection>
              {formError ? (
                <p role="alert" className="text-sm text-destructive">
                  {formError}
                </p>
              ) : null}
            </RecordSections>
          </FormSheet>

          {formError && !createOpen && !editing ? (
            <Alert variant="destructive">
              <AlertTitle>Stock count action failed</AlertTitle>
              <AlertDescription>{formError}</AlertDescription>
            </Alert>
          ) : null}

          <section
            aria-label="Stock counts"
            className="flex min-w-0 flex-col gap-4 pt-4"
          >
            <QueryGate
              isPending={sessions.isPending}
              error={sessions.error}
              onRetry={() => sessions.refetch()}
              isRetrying={sessions.isFetching}
              errorTitle="Could not load stock counts"
            >
              {rows.length === 0 ? (
                <Empty
                  kind={allRows.length > 0 ? "no-results" : "nothing-yet"}
                  className="min-h-64"
                >
                  <EmptyHeader>
                    <EmptyMedia variant="icon">
                      <HugeiconsIcon icon={Task01Icon} aria-hidden="true" />
                    </EmptyMedia>
                    <EmptyTitle>
                      {allRows.length === 0
                        ? "No stock counts yet"
                        : filtered
                          ? "No matching stock counts"
                          : view === "open"
                            ? "No open stock counts"
                            : "No applied stock counts yet"}
                    </EmptyTitle>
                    <EmptyDescription>
                      {allRows.length === 0
                        ? "Start a stock count, then record what you count."
                        : filtered
                          ? "Try another note, location or status."
                          : view === "open"
                            ? "Drafts still being counted appear here."
                            : "Counts the owner has applied appear here."}
                    </EmptyDescription>
                  </EmptyHeader>
                  {allRows.length > 0 && filtered ? (
                    <EmptyContent>
                      <Button
                        type="button"
                        variant="outline"
                        onClick={clearFilters}
                      >
                        Clear filters
                      </Button>
                    </EmptyContent>
                  ) : null}
                </Empty>
              ) : (
                <RecordsTable
                  density="register"
                  dividers={false}
                  rows={rows}
                  columns={columns}
                  caption="Stock counts"
                  emptyTitle="No stock counts yet"
                  emptyDescription="Start a stock count, then record what you count."
                  onRowClick={(row) => openCount(row.id)}
                  selectedRowId={
                    sheetOpen || editing ? (selectedId ?? undefined) : undefined
                  }
                  sort={sort}
                  columnMenu={registerColumns.menu}
                  columnFit
                  pinFirstColumn
                  footer={registerFooter(rows.length, {
                    one: "stock count",
                    many: "stock counts",
                  })}
                />
              )}
            </QueryGate>
          </section>

          {pageOpen ? null : stocktakeSheet}

          <FormSheet
            open={editing}
            // Closing keeps typed counts: reopening the same count shows them.
            onOpenChange={(next) => {
              if (!next) {
                setEditorOpen(false)
                onSearchChange({ stocktake: undefined })
              }
            }}
            title={session ? stocktakeName(session) : "Stock count"}
            description={
              session ? `Stock count at ${sessionLocation(session)}` : undefined
            }
            headerLayout="record"
            titleLeading={<CountAvatar />}
            headerRow={session ? <StocktakeStatus session={session} /> : null}
            size="full"
            contentSizing="fill"
            mobileDrawerSize="tall"
            mobileClosePlacement="header"
            footerDensity="band"
            pending={approve.isPending}
            footer={
              session ? (
                <div className="flex w-full flex-wrap items-center justify-between gap-2">
                  <p
                    id="stocktake-apply-reason"
                    role="status"
                    className="min-w-0 text-sm text-muted-foreground"
                  >
                    {countFooterText}
                  </p>
                  {editable ? (
                    <div className="flex flex-wrap items-center gap-2">
                      <Button
                        type="button"
                        variant="ghost"
                        onClick={() => {
                          if (countsDirty) {
                            setRebaseConfirmation(session)
                          } else {
                            rebase.mutate(session)
                          }
                        }}
                        disabled={rebase.isPending || saveCounts.isPending}
                      >
                        {rebase.isPending ? "Refreshing" : "Refresh count"}
                      </Button>
                      <Button
                        type="button"
                        variant={
                          !isOwner || countsDirty ? "default" : "outline"
                        }
                        onClick={() => saveCounts.mutate(session)}
                        disabled={saveCounts.isPending || rebase.isPending}
                      >
                        {saveCounts.isPending ? "Saving" : "Save counts"}
                      </Button>
                      {isOwner ? (
                        <Button
                          type="button"
                          variant={countsDirty ? "outline" : "default"}
                          onClick={() => {
                            setApplyAttempted(true)
                            setFormError(null)
                            approve.mutate(session)
                          }}
                          aria-describedby={
                            applyBlockedReason
                              ? "stocktake-apply-reason"
                              : undefined
                          }
                          disabled={
                            approve.isPending || applyBlockedReason !== null
                          }
                        >
                          {approve.isPending ? (
                            <>
                              <Spinner data-icon="inline-start" />
                              Applying…
                            </>
                          ) : (
                            "Apply count"
                          )}
                        </Button>
                      ) : null}
                    </div>
                  ) : null}
                </div>
              ) : null
            }
          >
            <QueryGate
              isPending={detail.isPending}
              error={detail.error}
              onRetry={() => detail.refetch()}
              isRetrying={detail.isFetching}
              errorTitle="Could not load the stock count"
            >
              {session ? (
                <RecordSections>
                  {/* One notice at a time, the most pressing first. */}
                  {formError ? (
                    <Alert variant="destructive">
                      <AlertTitle>Stock count action failed</AlertTitle>
                      <AlertDescription>{formError}</AlertDescription>
                    </Alert>
                  ) : approved ? null : versionMismatch ? (
                    <Alert variant="destructive">
                      <AlertTitle>Draft updated while editing</AlertTitle>
                    </Alert>
                  ) : session.stale ? (
                    <Alert variant="destructive">
                      <AlertTitle>
                        Stock changed since the count started
                      </AlertTitle>
                    </Alert>
                  ) : session.recount_required ? (
                    <Alert>
                      <AlertTitle>Count again before saving</AlertTitle>
                    </Alert>
                  ) : null}
                  {sessions.error ? (
                    <ErrorAlert
                      error={sessions.error}
                      title="Could not refresh the stock count list"
                      onRetry={() => sessions.refetch()}
                      isRetrying={sessions.isFetching}
                    />
                  ) : null}
                  <RecordSection title="Details">
                    <RecordRow icon={Location01Icon} label="Location">
                      {sessionLocation(session)}
                    </RecordRow>
                    <RecordRow icon={Clock01Icon} label="Count started">
                      {formatOccurredAt(session.snapshot_at)}
                    </RecordRow>
                    <RecordRow icon={CheckListIcon} label="Counted">
                      {summary
                        ? `${summary.counted} of ${summary.total} lines`
                        : "—"}
                    </RecordRow>
                  </RecordSection>
                  <section
                    aria-label="Count lines"
                    className="flex min-w-0 flex-col gap-1"
                  >
                    <SectionTitle size="sm" level={3}>
                      Count lines
                    </SectionTitle>
                    <RecordsTable
                      rows={session.lines}
                      caption="Expected and counted quantities"
                      emptyTitle="Nothing to count here"
                      emptyDescription="No expected stock at this location."
                      columns={[
                        {
                          id: "item",
                          header: "Item",
                          width: "identity",
                          cell: (row) => (
                            <div>
                              <p>{lineItemName(row)}</p>
                              <p className="text-xs text-muted-foreground">
                                {row.sku}
                                {row.device_id
                                  ? ` · ${deviceLabel(row.device_id)}`
                                  : ""}
                              </p>
                            </div>
                          ),
                        },
                        {
                          id: "expected",
                          header: "Expected",
                          numeric: true,
                          width: "compact",
                          cell: (row) => displayQuantity(row.expected_quantity),
                        },
                        {
                          id: "counted",
                          header: "Counted",
                          width: "compact",
                          cell: (row) => {
                            const key = `${row.variant_id}~${row.device_id ?? ""}`
                            return (
                              <CountCell
                                session={session}
                                lineKey={key}
                                initial={
                                  counts[key] ?? row.counted_quantity ?? ""
                                }
                                disabled={
                                  !editable ||
                                  saveCounts.isPending ||
                                  rebase.isPending
                                }
                                onChange={updateCount}
                              />
                            )
                          },
                        },
                        {
                          id: "variance",
                          header: "Difference",
                          numeric: true,
                          width: "money",
                          cell: (row) => (
                            <div>
                              <p>
                                {row.variance_quantity === null
                                  ? "—"
                                  : displayQuantity(row.variance_quantity)}
                              </p>
                              {row.variance_value ? (
                                <p className="text-xs text-muted-foreground">
                                  <MoneyText value={row.variance_value} />
                                </p>
                              ) : null}
                            </div>
                          ),
                        },
                      ]}
                    />
                    {showRecount ? (
                      <Field orientation="horizontal">
                        <Checkbox
                          id="confirm-recount"
                          checked={effectiveConfirmed}
                          disabled={!editable}
                          onCheckedChange={(checked) => {
                            stampEditVersion()
                            setRecountConfirmed(checked)
                          }}
                        />
                        <FieldLabel htmlFor="confirm-recount">
                          I counted again after stock changed
                        </FieldLabel>
                      </Field>
                    ) : null}
                  </section>
                  {approved ? (
                    <Alert>
                      <AlertTitle>
                        Applied
                        {session.approval_reason
                          ? ` · ${reasonLabel(session.approval_reason)}`
                          : ""}
                      </AlertTitle>
                    </Alert>
                  ) : isOwner ? (
                    <RecordFieldSection title="Apply count">
                      <RecordFieldRow
                        icon={TaskEdit01Icon}
                        label="Reason"
                        htmlFor="stocktake-reason"
                        labelWidth="wide"
                      >
                        <AppSelect
                          id="stocktake-reason"
                          value={approveReason}
                          onChange={setApproveReason}
                          disabled={approve.isPending}
                          placeholder="Select reason"
                          options={REASON_OPTIONS}
                        />
                      </RecordFieldRow>
                      <PostingDateRows
                        date={applyDate}
                        idPrefix="stocktake"
                        pending={approve.isPending}
                        showErrors={applyAttempted}
                        period={{
                          value: approvePeriod,
                          onChange: (value) => {
                            markPeriodTouched()
                            setApprovePeriod(value)
                          },
                          periods: openPeriods.data,
                          automatic: periodIsDefault,
                        }}
                      />
                      <RecordFieldRow
                        icon={Note01Icon}
                        label="Note"
                        htmlFor="stocktake-approve-note"
                        labelWidth="wide"
                        invalid={
                          applyAttempted &&
                          approveReason === "other" &&
                          !approveNote.trim()
                        }
                      >
                        <Input
                          id="stocktake-approve-note"
                          value={approveNote}
                          disabled={approve.isPending}
                          onChange={(event) =>
                            setApproveNote(event.target.value)
                          }
                          placeholder={
                            approveReason === "other"
                              ? "Required for the Other reason"
                              : "e.g. Counter recount verified with supervisor"
                          }
                          maxLength={500}
                        />
                      </RecordFieldRow>
                      <div className="flex min-w-0 flex-col gap-4 pt-2">
                        <ExtraStockCostEditor
                          items={extraStockItems(session)}
                          value={extraStockCosts}
                          onChange={(variantId, next) =>
                            setExtraStockCosts((current) => ({
                              ...current,
                              [variantId]: next,
                            }))
                          }
                        />
                        {session.lines
                          .filter(
                            (line) =>
                              (line.variance_quantity ?? "")
                                .trim()
                                .startsWith("-") && !line.device_id
                          )
                          .map((line) => (
                            <ShortageLotEditor
                              key={line.id}
                              idPrefix={`Shortage of ${lineItemName(line)}`}
                              variantId={line.variant_id}
                              locationId={session.location_id}
                              value={shortageLots[line.variant_id] ?? []}
                              onChange={(rows) =>
                                setShortageLots((current) => ({
                                  ...current,
                                  [line.variant_id]: rows,
                                }))
                              }
                            />
                          ))}
                      </div>
                    </RecordFieldSection>
                  ) : null}
                </RecordSections>
              ) : null}
            </QueryGate>
          </FormSheet>
        </div>
      </Tabs>
    </>
  )
}
