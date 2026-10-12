import { RecordPanel } from "@/components/ui/record-panel"
import {
  CenteredWorkspaceHeader,
  SectionTitle,
} from "@/components/workspace-heading"
import { Checkbox } from "@/components/ui/checkbox"
import { useEffect, useRef, useState } from "react"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { useBusinessMutation as useMutation } from "@/lib/use-business-mutation"
import { useNavigate } from "@tanstack/react-router"
import { toast } from "sonner"
import { Add01Icon } from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyTitle,
} from "@/components/ui/empty"

import { MoneyText } from "@/components/money-text"
import { PeriodField } from "@/components/period-field"
import { FormSheet } from "@/components/form-sheet"
import { PostingReview } from "@/components/posting-review"
import { AppSelect } from "@/components/app-select"
import { ErrorAlert, QueryGate } from "@/components/query-state"
import { RecordsTable } from "@/components/records-table"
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
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Field, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Spinner } from "@/components/ui/spinner"
import { SidebarTrigger } from "@/components/ui/sidebar"
import { useAuth } from "@/lib/auth"
import { can } from "@/lib/permissions"
import { newIdempotencyKey } from "@/lib/idempotency"
import { locationLabel } from "@/lib/location-label"
import { utcToQatarWall } from "@/lib/qatar"
import { useDefaultPeriod } from "@/lib/use-default-period"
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
import { ApiRequestError, isDefiniteRejection } from "@/lib/http"
import { keys, refreshAfterPosting } from "@/lib/query-keys"
import { businessQueryKey } from "@/lib/session-runtime"
import type { StocktakeLine, StocktakeSession } from "@/lib/types"
import {
  EMPTY_EXTRA_STOCK_COST,
  type ExtraStockCost,
  type ExtraStockItem,
} from "./extra-stock-cost"
import { ExtraStockCostEditor } from "./extra-stock-cost-editor"
import { ShortageLotEditor, type ShortageLotRow } from "./shortage-lot-editor"
import { StocktakeBrowser } from "./stocktake-browser"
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

export function StocktakesWorkspace({
  createRequested = false,
}: {
  createRequested?: boolean
}) {
  const { user } = useAuth()
  // Reading counts follows the role; starting, counting and refreshing a
  // count follow the per-person stock permission.
  const canManage = can(user, "stock_manage")
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const selectedIdRef = useRef<string | null>(null)
  const editorRef = useRef<HTMLElement | null>(null)
  const [editorOpen, setEditorOpen] = useState(false)
  const [createOpen, setCreateOpen] = useState(false)
  const [mobileDrawerOpen, setMobileDrawerOpen] = useState(false)
  const [wide, setWide] = useState(
    () => typeof window !== "undefined" && window.innerWidth >= 1280
  )
  const [note, setNote] = useState("")
  const [counts, setCounts] = useState<Record<string, string>>({})
  const [rebaseConfirmation, setRebaseConfirmation] =
    useState<StocktakeSession | null>(null)
  const [recountConfirmed, setRecountConfirmed] = useState(false)
  const [formError, setFormError] = useState<string | null>(null)
  useEffect(() => {
    if (!createRequested || !canManage) return
    let active = true
    queueMicrotask(() => {
      if (!active) return
      setFormError(null)
      setCreateOpen(true)
      void navigate({
        to: "/stocktakes",
        search: { create: undefined },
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
  const [reviewOpen, setReviewOpen] = useState(false)
  // Applying posts at today's Qatar date, so the single open period
  // containing today is chosen for the owner (still changeable).
  const [today] = useState(() => utcToQatarWall(new Date()).slice(0, 10))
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
    enabled: user?.role === "owner",
  })
  const locations = useQuery({
    queryKey: keys.inventoryLocations,
    queryFn: fetchInventoryLocations,
    enabled: user?.role !== "cashier",
  })
  const currentLocation = locations.data?.find(
    (location) => location.is_current
  )
  const previewId = selectedId ?? sessions.data?.[0]?.id ?? null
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

  useEffect(() => {
    const onResize = () => {
      const nextWide = window.innerWidth >= 1280
      setWide(nextWide)
      if (nextWide) setMobileDrawerOpen(false)
    }
    window.addEventListener("resize", onResize)
    return () => window.removeEventListener("resize", onResize)
  }, [])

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
      openSession(session.id)
      setEditorOpen(true)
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
      setReviewOpen(false)
      // Show the applied count at once so Apply count cannot be pressed on
      // the old version while everything else refreshes.
      queryClient.setQueryData(keys.stocktake(session.id), session)
      // Stock, ledger and reports changed, not only the stocktake itself.
      // Not awaited, so controls unlock while the screens refresh.
      void refreshAfterPosting(queryClient).then((refreshed) => {
        if (!refreshed)
          toast.warning(
            "Stock count applied. Reload the page to see the latest details."
          )
      })
      if (selectedIdRef.current !== session.id) return
      setFormError(null)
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
    selectedIdRef.current = id
    setSelectedId(id)
    setRebaseConfirmation(null)
    setCounts({})
    setRecountConfirmed(false)
    setFormError(null)
    setEditVersion(null)
    setApproveReason("count_correction")
    setApproveNote("")
    setApprovePeriod("")
    resetPeriodDefault()
    setReviewOpen(false)
    setExtraStockCosts({})
    setShortageLots({})
  }

  const showEditor = (id: string) => {
    openSession(id)
    setMobileDrawerOpen(false)
    setEditorOpen(true)
    window.setTimeout(() => {
      editorRef.current?.scrollIntoView?.({
        behavior: "smooth",
        block: "start",
      })
    }, 0)
  }

  const session = detail.data
  const approved = session ? isStocktakeApproved(session) : false
  const { markTouched: markPeriodTouched, reset: resetPeriodDefault } =
    useDefaultPeriod({
      periods: openPeriods.data,
      effectiveDate: today,
      value: approvePeriod,
      onChange: setApprovePeriod,
      // After an unconfirmed apply, keep the reviewed period so a retry
      // resends the identical request.
      locked:
        approve.isPending ||
        (approve.isError && !isDefiniteRejection(approve.error)),
    })
  const summary = session ? countSummary(session) : null
  const chosenPeriod = openPeriods.data?.find(
    (period) => period.id === approvePeriod
  )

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

  if (user?.role === "cashier") {
    return (
      <Empty kind="read-only" className="min-h-64">
        <EmptyHeader>
          <EmptyTitle>Stock counts are restricted</EmptyTitle>
          <EmptyDescription>
            Owner or accountant access is required. Cashiers have no stock count
            access.
          </EmptyDescription>
        </EmptyHeader>
      </Empty>
    )
  }

  return (
    <div className="flex min-w-0 flex-col gap-6">
      <CenteredWorkspaceHeader
        title="Stock counts"
        leading={
          <SidebarTrigger className="relative z-10 size-11 shrink-0 md:hidden" />
        }
        trailing={
          canManage ? (
            <div className="relative z-10 ms-auto flex shrink-0 items-center">
              <Button
                type="button"
                aria-label="Start stock count"
                size="header-action"
                onClick={() => {
                  setFormError(null)
                  setCreateOpen(true)
                }}
              >
                <HugeiconsIcon icon={Add01Icon} size={17} aria-hidden="true" />
                <span className="md:hidden">New</span>
                <span className="hidden md:inline">Start stock count</span>
              </Button>
            </div>
          ) : undefined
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

      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Start stock count</DialogTitle>
            <DialogDescription>
              Count the stock at{" "}
              {currentLocation ? locationLabel(currentLocation) : "this shop"},
              then record what you count. Stock changes only when the owner
              applies the count.
            </DialogDescription>
          </DialogHeader>
          <form
            className="grid gap-4"
            onSubmit={(event) => {
              event.preventDefault()
              create.mutate()
            }}
          >
            <Field>
              <FieldLabel htmlFor="stocktake-note">Note (optional)</FieldLabel>
              <Input
                id="stocktake-note"
                value={note}
                onChange={(event) => setNote(event.target.value)}
                placeholder="e.g. End-of-week counter check"
                maxLength={500}
              />
            </Field>
            {formError ? (
              <Alert variant="destructive">
                <AlertTitle>Could not start draft</AlertTitle>
                <AlertDescription>{formError}</AlertDescription>
              </Alert>
            ) : null}
            <DialogFooter>
              <Button type="submit" disabled={create.isPending}>
                {create.isPending
                  ? "Starting"
                  : currentLocation
                    ? `Start count at ${locationLabel(currentLocation)}`
                    : "Start count"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {formError && !createOpen && !reviewOpen ? (
        <Alert variant="destructive">
          <AlertTitle>Stock count action failed</AlertTitle>
          <AlertDescription>{formError}</AlertDescription>
        </Alert>
      ) : null}

      <QueryGate
        isPending={sessions.isPending}
        error={sessions.error}
        onRetry={() => sessions.refetch()}
        isRetrying={sessions.isFetching}
        errorTitle="Could not load stock counts"
      >
        <StocktakeBrowser
          sessions={sessions.data ?? []}
          selectedId={previewId}
          selectedSession={detail.data ?? null}
          detailPending={detail.isPending}
          detailError={detail.error}
          onRetryDetail={() => void detail.refetch()}
          onSelect={(id) => {
            openSession(id)
            if (!wide) setMobileDrawerOpen(true)
          }}
          onOpen={showEditor}
          onContinue={() => {
            if (previewId) showEditor(previewId)
          }}
          mobileDrawerOpen={mobileDrawerOpen}
          onMobileDrawerOpenChange={setMobileDrawerOpen}
          editorOpen={editorOpen}
          wide={wide}
          deviceLabel={deviceLabel}
        />
      </QueryGate>

      {selectedId && editorOpen ? (
        <QueryGate
          isPending={detail.isPending}
          error={detail.error}
          onRetry={() => detail.refetch()}
          isRetrying={detail.isFetching}
          errorTitle="Could not load the stock count draft"
        >
          {session ? (
            <RecordPanel
              render={<section ref={editorRef} />}
              padding="default"
              spacing="default"
              className="grid scroll-mt-20"
            >
              <div>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="-ms-2"
                  onClick={() => {
                    setEditorOpen(false)
                    window.scrollTo?.({ top: 0, behavior: "smooth" })
                  }}
                >
                  Back to stock counts
                </Button>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <SectionTitle size="sm">
                  {approved ? "Applied" : "Draft"} at {sessionLocation(session)}
                </SectionTitle>
                {approved ? (
                  <Badge variant="outline">Applied</Badge>
                ) : session.stale ? (
                  <Badge variant="destructive">Out of date</Badge>
                ) : (
                  <Badge variant="secondary">Up to date</Badge>
                )}
              </div>
              {session.stale && !approved ? (
                <Alert variant="destructive">
                  <AlertTitle>Stock changed since the count started</AlertTitle>
                  <AlertDescription>
                    A stock change since the count started makes these expected
                    quantities out of date. Refresh the count, then count again
                    before saving.
                  </AlertDescription>
                </Alert>
              ) : null}
              {versionMismatch && !approved ? (
                <Alert variant="destructive">
                  <AlertTitle>Draft updated while editing</AlertTitle>
                  <AlertDescription>
                    Someone else changed this draft. Your counts are kept for
                    you to check, but cannot be saved until you review the
                    updated draft.
                  </AlertDescription>
                </Alert>
              ) : null}
              {session.recount_required && !approved ? (
                <Alert>
                  <AlertTitle>Count again before saving</AlertTitle>
                  <AlertDescription>
                    Saved counts were made before stock changed. Check every
                    line and save again after counting.
                  </AlertDescription>
                </Alert>
              ) : null}
              {sessions.error ? (
                <ErrorAlert
                  error={sessions.error}
                  title="Could not refresh draft list"
                  onRetry={() => sessions.refetch()}
                  isRetrying={sessions.isFetching}
                />
              ) : null}
              <RecordPanel scroll="horizontal">
                <RecordsTable
                  rows={session.lines}
                  caption="Expected and counted quantities"
                  emptyTitle="Nothing to count here"
                  emptyDescription="No expected stock at this location. Counts of found stock can still be recorded once lines exist."
                  columns={[
                    {
                      id: "item",
                      header: "Item",
                      width: "identity",
                      cell: (row) => (
                        <div>
                          <p>
                            {row.product_name}
                            {row.variant_name !== row.product_name
                              ? ` · ${row.variant_name}`
                              : ""}
                          </p>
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
                      header: "Should be",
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
                            initial={counts[key] ?? row.counted_quantity ?? ""}
                            disabled={
                              !canManage ||
                              saveCounts.isPending ||
                              rebase.isPending ||
                              approved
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
              </RecordPanel>
              <Field orientation="horizontal">
                <Checkbox
                  id="confirm-recount"
                  checked={effectiveConfirmed}
                  disabled={!canManage || approved}
                  onCheckedChange={(checked) => {
                    stampEditVersion()
                    setRecountConfirmed(checked)
                  }}
                />
                <FieldLabel htmlFor="confirm-recount">
                  I counted again after stock changed
                </FieldLabel>
              </Field>
              {canManage ? (
                <div className="flex flex-wrap gap-2">
                  <Button
                    type="button"
                    onClick={() => saveCounts.mutate(session)}
                    disabled={
                      saveCounts.isPending || rebase.isPending || approved
                    }
                  >
                    {saveCounts.isPending
                      ? "Saving"
                      : "Save counts (stock unchanged)"}
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => {
                      if (Object.keys(counts).length > 0) {
                        setRebaseConfirmation(session)
                      } else {
                        rebase.mutate(session)
                      }
                    }}
                    disabled={
                      rebase.isPending || saveCounts.isPending || approved
                    }
                  >
                    {rebase.isPending ? "Refreshing" : "Refresh count"}
                  </Button>
                </div>
              ) : null}
              {approved ? (
                <Alert>
                  <AlertTitle>
                    Applied
                    {session.approval_reason
                      ? ` · ${reasonLabel(session.approval_reason)}`
                      : ""}
                  </AlertTitle>
                  <AlertDescription>
                    The stock count was applied in one step and cannot be
                    undone. If stock is wrong, make a stock correction.
                  </AlertDescription>
                </Alert>
              ) : user?.role === "owner" ? (
                <RecordPanel
                  aria-label="Apply count"
                  render={<section />}
                  padding="sm"
                  spacing="compact"
                  className="grid"
                >
                  <h3 className="text-sm font-medium">
                    Apply count (owner only)
                  </h3>
                  <p className="text-xs text-muted-foreground">
                    Missing stock is written off as a loss; extra stock is added
                    as a gain. An out-of-date count cannot be applied. It is
                    recorded in the chosen open accounting period.
                  </p>
                  <div className="grid gap-3 sm:grid-cols-2">
                    <Field>
                      <FieldLabel htmlFor="stocktake-reason">Reason</FieldLabel>
                      <AppSelect
                        id="stocktake-reason"
                        value={approveReason}
                        onChange={setApproveReason}
                        placeholder="Select reason"
                        options={REASON_OPTIONS}
                      />
                    </Field>
                    <PeriodField
                      id="stocktake-period"
                      value={approvePeriod}
                      onChange={(value) => {
                        markPeriodTouched()
                        setApprovePeriod(value)
                      }}
                    />
                  </div>
                  <Field>
                    <FieldLabel htmlFor="stocktake-approve-note">
                      Note
                      {approveReason === "other"
                        ? " (required)"
                        : " (optional)"}
                    </FieldLabel>
                    <Input
                      id="stocktake-approve-note"
                      value={approveNote}
                      onChange={(event) => setApproveNote(event.target.value)}
                      placeholder="e.g. Counter recount verified with supervisor"
                      maxLength={500}
                    />
                  </Field>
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
                        (line.variance_quantity ?? "").trim().startsWith("-") &&
                        !line.device_id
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
                  {applyBlockedReason ? (
                    <p
                      id="stocktake-apply-reason"
                      role="status"
                      className="text-sm text-muted-foreground"
                    >
                      {applyBlockedReason}
                    </p>
                  ) : null}
                  <div>
                    <Button
                      type="button"
                      onClick={() => {
                        setFormError(null)
                        setReviewOpen(true)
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
                      Review count
                    </Button>
                  </div>
                  <FormSheet
                    open={reviewOpen}
                    onOpenChange={setReviewOpen}
                    title="Apply stock count"
                    description="Check the count before it changes stock."
                    pending={approve.isPending}
                    contentSizing="content"
                    footer={
                      <>
                        <Button
                          type="button"
                          variant="outline"
                          disabled={approve.isPending}
                          onClick={() => setReviewOpen(false)}
                        >
                          Go back
                        </Button>
                        <Button
                          type="button"
                          disabled={
                            approve.isPending || applyBlockedReason !== null
                          }
                          onClick={() => approve.mutate(session)}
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
                      </>
                    }
                  >
                    <div className="flex flex-col gap-4">
                      <PostingReview
                        items={[
                          {
                            label: "Location",
                            value: sessionLocation(session),
                          },
                          {
                            label: "Lines counted",
                            value: summary
                              ? `${summary.counted} of ${summary.total}`
                              : "—",
                          },
                          {
                            label: "Differences",
                            value:
                              !summary || summary.differing === 0
                                ? "None. Stock already matches the count."
                                : `${summary.differing} ${summary.differing === 1 ? "item differs" : "items differ"} · ${summary.short} short, ${summary.extra} extra`,
                          },
                          {
                            label: "Reason",
                            value: reasonLabel(approveReason),
                          },
                          {
                            label: "Accounting period",
                            value: chosenPeriod
                              ? `${chosenPeriod.name} ${chosenPeriod.starts_on}`
                              : "Not chosen",
                          },
                        ]}
                        warning={
                          <p className="text-sm font-medium">
                            This changes stock and can&apos;t be undone.
                          </p>
                        }
                      />
                      {formError ? (
                        <Alert variant="destructive">
                          <AlertTitle>
                            Could not apply the stock count
                          </AlertTitle>
                          <AlertDescription>{formError}</AlertDescription>
                        </Alert>
                      ) : null}
                    </div>
                  </FormSheet>
                </RecordPanel>
              ) : null}
              <p className="text-xs text-muted-foreground">
                Differences are a preview only. Saving counts never changes
                stock. Only the owner applying the count does.
              </p>
            </RecordPanel>
          ) : null}
        </QueryGate>
      ) : null}
    </div>
  )
}
