import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { Link, useNavigate } from "@tanstack/react-router"
import { toast } from "@/lib/toast"
import {
  Task01Icon,
  PackageReceive01Icon,
  Settings02Icon,
} from "@hugeicons/core-free-icons"

import { DatabaseRegisterPage } from "@/components/database/database-register-page"
import type { DatabaseLegacyLink } from "@/components/database/use-database-register-page"
import { AppSelect } from "@/components/app-select"
import { errorMessage } from "@/components/form-utils"
import { HeldByAddress } from "@/components/held-by-address"
import { PostingDateRows } from "@/components/posting-date-row"
import { RecordAddFooter, RecordAddSheet } from "@/components/record-add-sheet"
import {
  ErrorAlert,
  PermissionAlert,
  QueryGate,
} from "@/components/query-state"
import {
  RECORD_ROW_VALUE,
  RecordFieldRow,
  RecordFieldSection,
  RecordRow,
  RecordSection,
  RecordSections,
} from "@/components/record-profile"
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
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Field, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Spinner } from "@/components/ui/spinner"
import { SectionTitle } from "@/components/workspace-heading"
import { WorkspaceToolbar } from "@/components/workspace-toolbar"
import { displayQuantity } from "@/lib/money"
import {
  approveStocktake,
  createStocktake,
  fetchOpenPeriods,
  fetchStocktake,
  fetchStocktakes,
  rebaseStocktake,
  recordStocktakeCounts,
} from "@/lib/api"
import { useAuth } from "@/lib/auth"
import { isDefiniteRejection } from "@/lib/http"
import { newIdempotencyKey } from "@/lib/idempotency"
import { locationLabel } from "@/lib/location-label"
import { can } from "@/lib/permissions"
import { formatShop } from "@/lib/shop-time"
import { keys, refreshAfterPosting } from "@/lib/query-keys"
import type { StocktakeLine, StocktakeSession } from "@/lib/types"
import { useBusinessMutation as useMutation } from "@/lib/use-business-mutation"
import { useBusinessToday } from "@/lib/use-business-today"
import { useDefaultPeriod } from "@/lib/use-default-period"
import { useTransactionDate } from "@/lib/use-transaction-date"
import {
  EMPTY_EXTRA_STOCK_COST,
  type ExtraStockCost,
  type ExtraStockItem,
} from "./extra-stock-cost"
import { ExtraStockCostEditor } from "./extra-stock-cost-editor"
import {
  DatabaseQuantityCell,
  DatabaseStatusChip,
} from "@/components/database/database-cells"
import { DatabaseInlineTable } from "@/components/database/database-inline-table"
import { DatabaseLinesTable } from "@/components/database/database-lines-table"
import { useInventoryLocations } from "./inventory-locations"
import { type StocktakeSearch, useInventorySearch } from "./inventory-search"
import { ShortageLotEditor, type ShortageLotRow } from "./shortage-lot-editor"
import {
  STOCKTAKE_LAYOUT_STORAGE_KEY,
  StocktakeSheet,
} from "./stocktake-browser"
import {
  DEFAULT_STOCKTAKE_VIEWS,
  countLineColumns,
  latestUpdatedFirst,
  STOCKTAKE_VIEWS_STORAGE_KEY,
  stocktakeColumns,
  stocktakeFace,
  stocktakeFilters,
  stocktakeGroups,
  stocktakeInView,
  stocktakeRowLabel,
  stocktakeSearchText,
} from "./stocktake-database"
import {
  STOCKTAKE_STATES,
  stocktakeName,
  stocktakeState,
} from "./stocktake-register-model"
import {
  countsChanged,
  isStocktakeApproved,
  sessionLocation,
} from "./stocktake-state"
import { quantityPositive } from "@/lib/money"
import { batchesCoverShortage, shortageOf } from "./shortage-quantity"
import { stockReasonName, stockReasonPickerOptions } from "./stock-reasons"

const REASON_OPTIONS = stockReasonPickerOptions()

/** The saved view an old `view=` link asks for. */
const LEGACY_VIEWS = { open: "open", applied: "applied" } as const

/** The state key an old `status=` link (the state's word) asks for. */
function legacyStatusKey(status: string | undefined) {
  return STOCKTAKE_STATES.find((state) => state.label === status)?.key
}

/**
 * Tabs, status, location and sort now live in the views: an old link's
 * view opens once, its status and location then narrow that view, and all
 * of them leave the URL.
 */
const STOCKTAKE_LEGACY_LINKS: readonly DatabaseLegacyLink<StocktakeSearch>[] = [
  {
    when: (search) =>
      Boolean(search.view || search.status || search.location || search.sort),
    view: (view, search) =>
      Boolean(
        search.view &&
        search.view !== "all" &&
        view.id === LEGACY_VIEWS[search.view]
      ),
    filters: (search) => {
      const status = legacyStatusKey(search.status)
      return {
        ...(status ? { status: [status] } : {}),
        ...(search.location ? { location: [search.location] } : {}),
      }
    },
    drop: {
      view: undefined,
      status: undefined,
      location: undefined,
      sort: undefined,
    },
  },
]

const stocktakeRowId = (row: { id: string }) => row.id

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
    if (!quantityPositive(line.variance_quantity ?? "")) continue
    items.set(line.variant_id, {
      variantId: line.variant_id,
      name: lineItemName(line),
    })
  }
  return [...items.values()]
}

/** A stock count's state as the shared status chip. */
function StocktakeStatus({ session }: { session: StocktakeSession }) {
  const state = stocktakeState(session)
  return (
    <DatabaseStatusChip tone={state.tone}>{state.label}</DatabaseStatusChip>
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
  // Applying posts at the shop's business date, so the single open period
  // containing it is chosen for the owner (still changeable).
  const today = useBusinessToday({ enabled: isOwner })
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
  const { current: currentLocation, options: locationOptions } =
    useInventoryLocations(user?.role !== "cashier")
  const previewId = selectedId
  const detail = useQuery({
    queryKey: keys.stocktake(previewId ?? "none"),
    queryFn: () => fetchStocktake(previewId ?? ""),
    enabled: user?.role !== "cashier" && previewId !== null,
  })
  // Count lines carry their device's IMEI and serial values, so a counted
  // device is named however many devices the shop holds.
  const deviceLabel = (deviceId: string) => {
    const line = detail.data?.lines.find(
      (candidate) => candidate.device_id === deviceId
    )
    if (!line) return "Device"
    return line.device_identifiers.join(" · ") || "No IMEI or serial number"
  }

  /** Names a count line for screen readers: item, item code and unit. */
  const countLineLabel = (line: StocktakeLine) =>
    `${lineItemName(line)} (${line.sku})${
      line.device_id ? ` · ${deviceLabel(line.device_id)}` : ""
    }`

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
      setFormError(errorMessage(error, "Could not start the stock count.")),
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
        setFormError(errorMessage(error, "Could not save counts."))
      }
    },
  })
  const rebase = useMutation({
    mutationFn: (session: StocktakeSession) =>
      rebaseStocktake(session.id, { expected_version: session.version }),
    onSuccess: async (session) => {
      toast.success("Count refreshed.")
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
        setFormError(errorMessage(error, "Could not refresh the count."))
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
          if (!quantityPositive(row.quantity)) {
            throw new Error(
              `Enter a quantity for each short batch of ${lineItemName(line)}.`
            )
          }
        }
        const shortage = shortageOf(variance)
        if (
          !shortage ||
          !batchesCoverShortage(
            rows.map((row) => row.quantity),
            shortage
          )
        ) {
          throw new Error(
            `Short batches of ${lineItemName(line)} must add up to the missing quantity (${displayQuantity(shortage ?? variance)}).`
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
        setFormError(errorMessage(error, "Could not apply the stock count."))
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
  // A count typed and then set back to the loaded one is not a change.
  const countsDirty = session
    ? countsChanged(session.lines, counts)
    : Object.keys(counts).length > 0
  const approvalBlocked =
    countsDirty ||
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

  // `stocktake=` opens that count's sheet (a row, previous and next, a
  // refresh, a shared link or Back); clearing it closes the sheet and the
  // count. Adjusted during render, so no effect is needed.
  const urlCount = search.stocktake
  const [seenUrlCount, setSeenUrlCount] = useState<string | undefined>()
  if (urlCount !== seenUrlCount) {
    setSeenUrlCount(urlCount)
    if (!urlCount) {
      setSheetOpen(false)
      setEditorOpen(false)
      // Counts left behind by browser Back or a link are gone, as after Close.
      setCounts({})
      setEditVersion(null)
    } else {
      if (urlCount !== selectedId) openSession(urlCount)
      if (!editorOpen) setSheetOpen(true)
    }
  }
  const startCreate = () => {
    setFormError(null)
    setCreateOpen(true)
  }
  const allRows = useMemo(() => sessions.data ?? [], [sessions.data])
  const latestSessions = useMemo(
    () => latestUpdatedFirst(sessions.data),
    [sessions.data]
  )
  const columns = useMemo(() => stocktakeColumns(), [])
  const filters = useMemo(
    () => stocktakeFilters(locationOptions),
    [locationOptions]
  )
  const groups = useMemo(() => stocktakeGroups(), [])
  const editing = selectedId !== null && editorOpen
  const editable = canManage && !approved
  // The recount check stays with a draft; an applied count has none.
  const showRecount = session !== undefined && !approved
  const currentLocationName = currentLocation
    ? locationLabel(currentLocation)
    : "This shop"

  if (user?.role === "cashier") {
    return (
      <div className="flex min-w-0 flex-col gap-6">
        <WorkspaceToolbar
          titleBand
          title="Stock counts"
          phoneTitle="Counts"
          titleIcon={Task01Icon}
        />
        <PermissionAlert action="view or start stock counts" />
      </div>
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

  return (
    <DatabaseRegisterPage
      definition={{
        title: "Stock counts",
        icon: Task01Icon,
        moreLabel: "More stock count actions",
        noun: ["stock count", "stock counts"],
        views: {
          storageKey: STOCKTAKE_VIEWS_STORAGE_KEY,
          defaults: DEFAULT_STOCKTAKE_VIEWS,
          firstGroup: "status",
        },
        columns,
        filters,
        groups,
        rowId: stocktakeRowId,
        rowLabel: stocktakeRowLabel,
        face: stocktakeFace,
        search: {
          label: "Search stock counts",
          placeholder: "Find note or location",
        },
        source: {
          kind: "client",
          // Latest update first, so a view with no sort keeps the count
          // just worked on at the top; the engine sorts, filters and searches.
          rows: latestSessions,
          status: sessions,
          match: stocktakeInView,
          searchText: stocktakeSearchText,
        },
        empty: {
          icon: Task01Icon,
          // A view's own filters are the view; the search narrows it.
          words: ({ searched }) =>
            allRows.length === 0
              ? {
                  title: "No stock counts yet",
                  description:
                    "Start a stock count, then record what you count.",
                  filtered: false,
                }
              : searched
                ? {
                    title: "No matching stock counts",
                    description: "Try another note or location.",
                    filtered: true,
                  }
                : {
                    title: "No stock counts here",
                    description: "Counts that match this view appear here.",
                    filtered: false,
                  },
        },
        loadError: {
          title: "Could not load stock counts",
          recovery:
            "Stock counts could not be loaded. Check the connection and try again.",
        },
      }}
      // The create flag is handled above, so it opens Start stock count.
      url={{
        search: { ...search, create: undefined },
        onChange: onSearchChange,
        onPush: onSearchPush,
      }}
      legacy={STOCKTAKE_LEGACY_LINKS}
      record={{
        key: "stocktake",
        layoutStorageKey: STOCKTAKE_LAYOUT_STORAGE_KEY,
        fullPage: "in-place",
        render: (slot) => (
          <StocktakeSheet
            views={slot.views}
            open={sheetOpen && selectedId !== null}
            onClose={slot.onClose}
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
            sheetLayout={slot.sheetLayout}
            presentation={slot.presentation}
            onBack={slot.onBack}
            ids={slot.ids}
            onSwitch={slot.onSwitch}
          />
        ),
      }}
      newRecord={{
        allowed: canManage,
        label: "Start count",
        start: startCreate,
        inLanes: false,
        saved: "Stock count started.",
      }}
      moreActions={[
        {
          label: "Stock history",
          icon: PackageReceive01Icon,
          render: <Link to="/stock-movements" />,
        },
        ...(isOwner
          ? [
              {
                label: "New stock correction",
                icon: Settings02Icon,
                render: <Link to="/adjustments" search={{ create: true }} />,
              },
            ]
          : []),
      ]}
    >
      {/* An action that failed after its sheet closed. */}
      {formError && !createOpen && !editing ? (
        <Alert variant="destructive">
          <AlertTitle>Stock count action failed</AlertTitle>
          <AlertDescription>{formError}</AlertDescription>
        </Alert>
      ) : null}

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
              Refreshing the count discards the counts you have typed but not
              saved. Saved counts are kept, but you must check them and count
              again before saving.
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

      <RecordAddSheet
        icon={Task01Icon}
        open={createOpen}
        onOpenChange={setCreateOpen}
        title="Start stock count"
        dirty={Boolean(note.trim())}
        onDiscard={() => setNote("")}
        pending={create.isPending}
        form={{
          onSubmit: (event) => {
            event.preventDefault()
            if (!create.isPending) create.mutate()
          },
          noValidate: true,
        }}
        footer={
          <RecordAddFooter summary="No stock changes yet">
            <Button type="submit" disabled={create.isPending}>
              {create.isPending ? "Starting…" : "Start count"}
            </Button>
          </RecordAddFooter>
        }
      >
        <RecordSections>
          <RecordFieldSection title="Stock count">
            <RecordFieldRow label="Location" htmlFor="stocktake-location">
              <output id="stocktake-location" className={RECORD_ROW_VALUE}>
                {currentLocationName}
              </output>
            </RecordFieldRow>
            <RecordFieldRow label="Note" htmlFor="stocktake-note">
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
            <Alert variant="destructive">
              <AlertTitle>Not saved</AlertTitle>
              <AlertDescription>{formError}</AlertDescription>
            </Alert>
          ) : null}
        </RecordSections>
      </RecordAddSheet>

      <HeldByAddress keys={["stocktake"]}>
        <RecordAddSheet
          open={editing}
          // Closing with unsaved counts asks first; Discard drops them.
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
          icon={Task01Icon}
          wide
          headerRow={session ? <StocktakeStatus session={session} /> : null}
          pending={approve.isPending}
          dirty={editable && countsDirty}
          onDiscard={() => {
            setCounts({})
            setEditVersion(null)
          }}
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
                      variant={!isOwner || countsDirty ? "default" : "outline"}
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
                  <RecordRow label="Location">
                    {sessionLocation(session)}
                  </RecordRow>
                  <RecordRow label="Started">
                    {formatShop(session.snapshot_at)}
                  </RecordRow>
                  <RecordRow label="Counted">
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
                  {editable ? (
                    // The live count: only the counted figures are open.
                    <DatabaseLinesTable
                      label="Expected and counted quantities"
                      storageKey="kawave.count-lines.draft.views.v1"
                      columns={countLineColumns({
                        itemName: lineItemName,
                        deviceLabel,
                      }).map((column) =>
                        column.id === "counted"
                          ? {
                              ...column,
                              cell: (row: StocktakeLine) => {
                                const key = `${row.variant_id}~${row.device_id ?? ""}`
                                return (
                                  <DatabaseQuantityCell
                                    label={`Counted quantity for ${countLineLabel(row)}`}
                                    value={
                                      counts[key] ?? row.counted_quantity ?? ""
                                    }
                                    disabled={
                                      saveCounts.isPending || rebase.isPending
                                    }
                                    onChange={(value) =>
                                      updateCount(key, value)
                                    }
                                  />
                                )
                              },
                            }
                          : column
                      )}
                      rows={session.lines}
                      rowId={(line) => line.id}
                      rowLabel={(line) => countLineLabel(line)}
                      empty="Nothing to count here. No expected stock at this location."
                    />
                  ) : (
                    // An applied count, or one this person may not edit,
                    // only shows its lines.
                    <DatabaseInlineTable
                      label="Expected and counted quantities"
                      storageKey="kawave.count-lines.views.v1"
                      columns={countLineColumns({
                        itemName: lineItemName,
                        deviceLabel,
                      })}
                      rows={session.lines}
                      rowId={(line) => line.id}
                      rowLabel={countLineLabel}
                      empty="Nothing to count here. No expected stock at this location."
                    />
                  )}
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
                        ? ` · ${stockReasonName(session.approval_reason)}`
                        : ""}
                    </AlertTitle>
                  </Alert>
                ) : isOwner ? (
                  <RecordFieldSection title="Apply count">
                    <RecordFieldRow label="Reason" htmlFor="stocktake-reason">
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
                      label="Note"
                      htmlFor="stocktake-approve-note"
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
                        onChange={(event) => setApproveNote(event.target.value)}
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
        </RecordAddSheet>
      </HeldByAddress>
    </DatabaseRegisterPage>
  )
}
