import { RecordPanel } from "@/components/ui/record-panel"
import { CenteredWorkspaceHeader } from "@/components/workspace-heading"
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
import { SidebarTrigger } from "@/components/ui/sidebar"
import { useAuth } from "@/lib/auth"
import { newIdempotencyKey } from "@/lib/idempotency"
import {
  approveStocktake,
  createStocktake,
  fetchStocktake,
  fetchStocktakes,
  rebaseStocktake,
  recordStocktakeCounts,
} from "@/lib/api"
import { ApiRequestError, isDefiniteRejection } from "@/lib/http"
import { keys, refreshAfterPosting } from "@/lib/query-keys"
import type { StocktakeSession } from "@/lib/types"
import { ShortageLotEditor, type ShortageLotRow } from "./shortage-lot-editor"
import { StocktakeBrowser } from "./stocktake-browser"
import { isStocktakeApproved } from "./stocktake-state"

function requestErrorMessage(error: unknown, fallback: string) {
  if (error instanceof ApiRequestError) return error.message
  if (error instanceof Error) return error.message
  return fallback
}

const REASON_OPTIONS = [
  { value: "count_correction", label: "Count correction" },
  { value: "damage", label: "Damage" },
  { value: "loss", label: "Loss" },
  { value: "found_stock", label: "Found stock" },
  { value: "other", label: "Other (note required)" },
]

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
  // Retain display identity while the dialog animates closed; only the
  // actionable confirmation controls posting.
  const [lastRebaseConfirmation, setLastRebaseConfirmation] =
    useState<StocktakeSession | null>(null)
  const [recountConfirmed, setRecountConfirmed] = useState(false)
  const [formError, setFormError] = useState<string | null>(null)
  useEffect(() => {
    if (!createRequested || user?.role === "cashier") return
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
  }, [createRequested, navigate, user?.role])
  const [approveReason, setApproveReason] = useState("count_correction")
  const [approveNote, setApproveNote] = useState("")
  const [approvePeriod, setApprovePeriod] = useState("")
  const [surplusInput, setSurplusInput] = useState("")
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
  const previewId = selectedId ?? sessions.data?.[0]?.id ?? null
  const detail = useQuery({
    queryKey: keys.stocktake(previewId ?? "none"),
    queryFn: () => fetchStocktake(previewId ?? ""),
    enabled: user?.role !== "cashier" && previewId !== null,
  })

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
      setFormError(requestErrorMessage(error, "Could not create stocktake.")),
  })
  const saveCounts = useMutation({
    mutationFn: (session: StocktakeSession) => {
      // Refuse to attach edits made against an older snapshot to this
      // version. The operator must reconcile after a remote update.
      if (editVersion !== null && editVersion !== session.version) {
        throw new Error(
          `This draft changed while you were editing (version ${editVersion} → ${session.version}). Review the refreshed snapshot and re-enter counts before saving.`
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
        setFormError(requestErrorMessage(error, "Could not rebase snapshot."))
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
          "Save counts and review refreshed variances before approving."
        )
      }
      if (!approvePeriod) {
        throw new Error("Choose an open period before approving.")
      }
      const surplusCosts = new Map<string, string>()
      const sessionVariants = new Set(
        session.lines.map((line) => line.variant_id)
      )
      for (const [index, raw] of surplusInput.split(/\n|,/).entries()) {
        if (!raw.trim()) continue
        const [variant, ...facts] = raw.split(":").map((part) => part.trim())
        if (!variant || !facts[0] || facts.length > 4) {
          throw new Error(
            "Surplus entries require variant-id:cost[:lot[:expiry[:supplier]]]."
          )
        }
        if (!sessionVariants.has(variant)) {
          throw new Error(
            `Surplus entry ${index + 1}: unknown variant ID "${variant}" for this session.`
          )
        }
        if (surplusCosts.has(variant)) {
          throw new Error(
            `Surplus entry ${index + 1}: duplicate variant ID "${variant}".`
          )
        }
        surplusCosts.set(variant, facts.join(":"))
      }
      const surplus_costs = session.lines.flatMap((line) => {
        const entered = (surplusCosts.get(line.variant_id) ?? "").trim()
        if (!entered) return []
        // cost[:lot[:expiry[:supplier]]] — lot facts required for
        // surpluses on lot-tracked variants.
        const [unit_cost, lot, expiry, supplier] = entered
          .split(":")
          .map((part) => part.trim())
        return [
          {
            variant_id: line.variant_id,
            unit_cost,
            supplier_lot_code: lot || null,
            expiry_date: expiry || null,
            supplier_id: supplier || null,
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
              `Shortage lots for ${line.variant_id} have an allocation without a quantity.`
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
            `Shortage lots for ${line.variant_id} must sum to the shortage quantity (${String(shortage)}).`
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
    onSuccess: async (session) => {
      approveAttempt.current = null
      // Stock, ledger and reports changed, not only the stocktake itself.
      const refreshed = await refreshAfterPosting(queryClient)
      if (!refreshed)
        toast.error(
          "Stocktake approved. Some displayed data could not refresh."
        )
      if (selectedIdRef.current !== session.id) return
      setFormError(null)
      setCounts({})
      setRecountConfirmed(false)
      setSurplusInput("")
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
        setFormError(requestErrorMessage(error, "Could not approve stocktake."))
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
    setSurplusInput("")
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

  if (user?.role === "cashier") {
    return (
      <Empty kind="read-only" className="min-h-64">
        <EmptyHeader>
          <EmptyTitle>Stocktakes are restricted</EmptyTitle>
          <EmptyDescription>
            Owner or accountant access is required. Cashiers have no stocktake
            access.
          </EmptyDescription>
        </EmptyHeader>
      </Empty>
    )
  }

  return (
    <div className="flex min-w-0 flex-col gap-6">
      <CenteredWorkspaceHeader
        title="Stocktakes"
        leading={
          <SidebarTrigger className="relative z-10 size-11 shrink-0 md:hidden" />
        }
        trailing={
          <div className="relative z-10 ms-auto flex shrink-0 items-center">
            <Button
              type="button"
              aria-label="Start new draft"
              size="header-action"
              onClick={() => {
                setFormError(null)
                setCreateOpen(true)
              }}
            >
              <HugeiconsIcon icon={Add01Icon} size={17} aria-hidden="true" />
              <span className="md:hidden">New</span>
              <span className="hidden md:inline">Start new draft</span>
            </Button>
          </div>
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
              Discard unsaved counts and rebase?
            </AlertDialogTitle>
            <AlertDialogDescription>
              Rebasing snapshot version {lastRebaseConfirmation?.version}{" "}
              discards your unsaved count entries after a successful rebase.
              Saved counts are retained, but you must review them and confirm
              the recount before saving again.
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
              Discard unsaved counts and rebase
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Start new stocktake draft</DialogTitle>
            <DialogDescription>
              Capture expected stock at the current location. You can save
              counts before the owner approves and posts the session.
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
              <FieldLabel htmlFor="stocktake-note">
                New draft note (optional)
              </FieldLabel>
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
                  : "Start draft at current location"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {formError && !createOpen ? (
        <Alert variant="destructive">
          <AlertTitle>Stocktake action failed</AlertTitle>
          <AlertDescription>{formError}</AlertDescription>
        </Alert>
      ) : null}

      <QueryGate
        isPending={sessions.isPending}
        error={sessions.error}
        onRetry={() => sessions.refetch()}
        isRetrying={sessions.isFetching}
        errorTitle="Could not load stocktakes"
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
        />
      </QueryGate>

      {selectedId && editorOpen ? (
        <QueryGate
          isPending={detail.isPending}
          error={detail.error}
          onRetry={() => detail.refetch()}
          isRetrying={detail.isFetching}
          errorTitle="Could not load stocktake draft"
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
                  Back to sessions
                </Button>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-base font-semibold">
                  {approved ? "Posted" : "Draft"} at {session.location_code} ·{" "}
                  {session.location_name}
                </h2>
                <Badge variant="outline">version {session.version}</Badge>
                {approved ? (
                  <Badge variant="outline">Posted</Badge>
                ) : session.stale ? (
                  <Badge variant="destructive">Stale snapshot</Badge>
                ) : (
                  <Badge variant="secondary">Snapshot current</Badge>
                )}
              </div>
              {session.stale && !approved ? (
                <Alert variant="destructive">
                  <AlertTitle>Stock moved since this snapshot</AlertTitle>
                  <AlertDescription>
                    An intervening stock change makes these expected quantities
                    stale. Rebase to refresh the snapshot, then confirm the
                    recount before saving counts.
                  </AlertDescription>
                </Alert>
              ) : null}
              {versionMismatch && !approved ? (
                <Alert variant="destructive">
                  <AlertTitle>Draft updated while editing</AlertTitle>
                  <AlertDescription>
                    Another operator changed this draft. Your entered counts are
                    kept for review but cannot save against the new version
                    until you reconcile them.
                  </AlertDescription>
                </Alert>
              ) : null}
              {session.recount_required && !approved ? (
                <Alert>
                  <AlertTitle>Recount confirmation required</AlertTitle>
                  <AlertDescription>
                    Saved counts predate a stock movement. Review every line and
                    save again with recount confirmation.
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
                  caption="Expected versus counted quantities"
                  emptyTitle="Snapshot is empty"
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
                            {row.device_id ? ` · Device ${row.device_id}` : ""}
                          </p>
                        </div>
                      ),
                    },
                    {
                      id: "expected",
                      header: "Expected",
                      numeric: true,
                      width: "compact",
                      cell: (row) => row.expected_quantity,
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
                      header: "Variance",
                      numeric: true,
                      width: "money",
                      cell: (row) => (
                        <div>
                          <p>{row.variance_quantity ?? "—"}</p>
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
                  disabled={approved}
                  onCheckedChange={(checked) => {
                    stampEditVersion()
                    setRecountConfirmed(checked)
                  }}
                />
                <FieldLabel htmlFor="confirm-recount">
                  Confirm recount after stock movement
                </FieldLabel>
              </Field>
              <div className="flex flex-wrap gap-2">
                <Button
                  type="button"
                  onClick={() => saveCounts.mutate(session)}
                  disabled={
                    saveCounts.isPending || rebase.isPending || approved
                  }
                >
                  {saveCounts.isPending ? "Saving" : "Save counts (no posting)"}
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => {
                    if (Object.keys(counts).length > 0) {
                      setLastRebaseConfirmation(session)
                      setRebaseConfirmation(session)
                    } else {
                      rebase.mutate(session)
                    }
                  }}
                  disabled={
                    rebase.isPending || saveCounts.isPending || approved
                  }
                >
                  {rebase.isPending ? "Rebasing" : "Rebase snapshot"}
                </Button>
              </div>
              {approved ? (
                <Alert>
                  <AlertTitle>
                    Posted
                    {session.approval_reason
                      ? ` · ${session.approval_reason}`
                      : ""}
                  </AlertTitle>
                  <AlertDescription>
                    Approval and posting were atomic. There is no undo through
                    generic reversal; post a new adjustment if stock is wrong.
                  </AlertDescription>
                </Alert>
              ) : user?.role === "owner" ? (
                <RecordPanel
                  aria-label="Approve and post"
                  render={<section />}
                  padding="sm"
                  spacing="compact"
                  className="grid"
                >
                  <h3 className="text-sm font-semibold">
                    Approve and post (owner only)
                  </h3>
                  <p className="text-xs text-muted-foreground">
                    Shortages debit the inventory-loss account; surpluses credit
                    inventory gains. Approval refuses stale snapshots and posts
                    atomically in the chosen open period.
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
                      onChange={setApprovePeriod}
                    />
                  </div>
                  <Field>
                    <FieldLabel htmlFor="stocktake-approve-note">
                      Approval note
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
                  <Field>
                    <FieldLabel htmlFor="stocktake-surplus-cost">
                      Documented unit cost for empty-pool surplus
                      (variant-id:cost[:lot[:expiry[:supplier]]] per line, comma
                      separated)
                    </FieldLabel>
                    <Input
                      id="stocktake-surplus-cost"
                      value={surplusInput}
                      onChange={(event) => setSurplusInput(event.target.value)}
                      placeholder="e.g. <variant-id>:4.00 (only used when the pool is empty)"
                    />
                  </Field>
                  {session.lines
                    .filter(
                      (line) =>
                        (line.variance_quantity ?? "").trim().startsWith("-") &&
                        !line.device_id
                    )
                    .map((line) => (
                      <ShortageLotEditor
                        key={line.id}
                        idPrefix={`Shortage ${line.variant_id}`}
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
                  {approvalBlocked ? (
                    <p role="status">
                      Save counts and review refreshed variances before
                      approving.
                    </p>
                  ) : null}
                  <div>
                    <Button
                      type="button"
                      onClick={() => approve.mutate(session)}
                      disabled={
                        approve.isPending || session.stale || approvalBlocked
                      }
                    >
                      {approve.isPending ? "Posting" : "Approve and post"}
                    </Button>
                  </div>
                </RecordPanel>
              ) : null}
              <p className="text-xs text-muted-foreground">
                Variance previews only. Saving counts never adjusts stock or the
                ledger. Only an explicit owner approval posts.
              </p>
            </RecordPanel>
          ) : null}
        </QueryGate>
      ) : null}
    </div>
  )
}
