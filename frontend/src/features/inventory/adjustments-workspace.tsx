import { useEffect, useMemo, useRef, useState } from "react"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { Link, useNavigate } from "@tanstack/react-router"
import { toast } from "@/lib/toast"
import { DatabaseRegisterPage } from "@/components/database/database-register-page"
import type { DatabaseLegacyLink } from "@/components/database/use-database-register-page"
import {
  Settings02Icon,
  Task01Icon,
  PackageReceive01Icon,
} from "@hugeicons/core-free-icons"

import { DatePickerField } from "@/components/date-picker-field"
import { AppSelect } from "@/components/app-select"
import { useRetainedPostingGuard } from "@/components/command-palette/retained-posting-guard"
import { RecordAddFooter, RecordAddSheet } from "@/components/record-add-sheet"
import { errorMessage } from "@/components/form-utils"
import { PostingDateRows } from "@/components/posting-date-row"
import { PermissionAlert } from "@/components/query-state"
import {
  RecordFieldRow,
  RecordFieldSection,
  RecordSections,
} from "@/components/record-profile"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { FieldDescription, FieldError } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { WorkspaceToolbar } from "@/components/workspace-toolbar"
import {
  createAdjustment,
  fetchAdjustments,
  fetchOpenPeriods,
  fetchParties,
  fetchVariants,
} from "@/lib/api"
import { useAuth } from "@/lib/auth"
import { ApiRequestError } from "@/lib/http"
import { newIdempotencyKey } from "@/lib/idempotency"
import { locationLabel } from "@/lib/location-label"
import { UNCERTAIN_OUTCOME_MESSAGE } from "@/lib/plain-messages"
import { keys, refreshAfterPosting } from "@/lib/query-keys"
import { useBusinessMutation as useMutation } from "@/lib/use-business-mutation"
import { useBusinessToday } from "@/lib/use-business-today"
import { useDefaultPeriod } from "@/lib/use-default-period"
import { useTransactionDate } from "@/lib/use-transaction-date"
import { keepEnterFromPosting } from "@/lib/keep-enter-from-posting"
import {
  ADJUSTMENT_LAYOUT_STORAGE_KEY,
  AdjustmentSheet,
} from "./adjustment-register"
import { AdjustmentDraftLinesTable } from "./adjustment-draft-lines"
import {
  emptyAdjustmentLine,
  type AdjustmentDraftLine,
} from "./adjustment-draft-model"
import {
  ADJUSTMENT_VIEWS_STORAGE_KEY,
  DEFAULT_ADJUSTMENT_VIEWS,
  adjustmentColumns,
  adjustmentFace,
  adjustmentFilters,
  adjustmentGroups,
  adjustmentInView,
  adjustmentRowLabel,
  adjustmentSearchText,
} from "./adjustment-database"
import { buildAdjustmentPayload } from "./adjustment-request"
import { type AdjustmentSearch, useInventorySearch } from "./inventory-search"
import { useInventoryLocations } from "./inventory-locations"
import { ShortageLotEditor } from "./shortage-lot-editor"
import {
  ADJUSTMENT_REASON_CODES,
  stockReasonPickerOptions,
} from "./stock-reasons"

const REASON_PICKER_OPTIONS = stockReasonPickerOptions(ADJUSTMENT_REASON_CODES)

type DraftLine = AdjustmentDraftLine

type AdjustmentBody = Omit<
  Parameters<typeof createAdjustment>[0],
  "idempotency_key"
>

const adjustmentRowId = (row: { id: string }) => row.id

/**
 * Older links carry the view, reason, location and sort: the view, reason
 * and location open once, and all four leave the URL.
 */
const ADJUSTMENT_LEGACY_LINKS: readonly DatabaseLegacyLink<AdjustmentSearch>[] =
  [
    {
      when: (search) =>
        Boolean(search.view || search.reason || search.location || search.sort),
      view: (view, search) =>
        Boolean(
          search.view && search.view !== "all" && view.id === search.view
        ),
      filters: (search) => ({
        ...(search.reason ? { reason: [search.reason] } : {}),
        ...(search.location ? { location: [search.location] } : {}),
      }),
      drop: {
        view: undefined,
        reason: undefined,
        location: undefined,
        sort: undefined,
      },
    },
  ]

export function AdjustmentsWorkspace({
  createRequested = false,
  search: routeSearch,
  onSearchChange: onRouteSearchChange,
  onSearchPush,
}: {
  createRequested?: boolean
  /** The route's search params; without them the register keeps its own. */
  search?: AdjustmentSearch
  onSearchChange?: (patch: Partial<AdjustmentSearch>) => void
  /** Opens a correction's full page as a new history entry, so Back returns. */
  onSearchPush?: (patch: Partial<AdjustmentSearch>) => void
}) {
  const { user } = useAuth()
  const isOwner = user?.role === "owner"
  const navigate = useNavigate({ from: "/adjustments" })
  const queryClient = useQueryClient()
  const [search, onSearchChange] = useInventorySearch(
    routeSearch,
    onRouteSearchChange
  )
  const [open, setOpen] = useState(false)
  // An unconfirmed save may still have committed server-side. While set,
  // the sheet holds open, every field locks and Save correction only
  // resends the identical body under the same key.
  const [uncertain, setUncertain] = useState(false)
  useEffect(() => {
    if (!createRequested || !isOwner) return
    let active = true
    queueMicrotask(() => {
      if (!active) return
      setOpen(true)
      // Only the create flag leaves the URL; the register's view stays.
      void navigate({
        to: "/adjustments",
        search: (previous) => ({ ...previous, create: undefined }),
        replace: true,
      })
    })
    return () => {
      active = false
    }
  }, [createRequested, navigate, isOwner])
  const [submitted, setSubmitted] = useState(false)
  // The body actually sent: an unconfirmed outcome retries exactly this.
  const [sentBody, setSentBody] = useState<AdjustmentBody | null>(null)
  const [periodId, setPeriodId] = useState("")
  const [locationId, setLocationId] = useState("")
  const [reason, setReason] = useState("count_correction")
  const [note, setNote] = useState("")
  const [lines, setLines] = useState<DraftLine[]>(() => [emptyAdjustmentLine()])
  const [formError, setFormError] = useState<string | null>(null)
  // The sent key persists until the correction succeeds or is definitely
  // rejected. If saving commits but its response is lost, the retry
  // replays instead of saving a second correction and GL document.
  const [adjKey, setAdjKey] = useState<string | null>(null)
  const nextAdjKey = () => {
    if (adjKey) return adjKey
    const fresh = newIdempotencyKey("adj")
    setAdjKey(fresh)
    return fresh
  }

  const list = useQuery({
    queryKey: keys.adjustments,
    queryFn: fetchAdjustments,
    enabled: isOwner,
  })
  const locations = useInventoryLocations(isOwner)
  const { name: locationName, options: locationOptions } = locations
  const columns = useMemo(
    () => adjustmentColumns({ locationName, locationOptions }),
    [locationName, locationOptions]
  )
  const filters = useMemo(
    () => adjustmentFilters(locationOptions),
    [locationOptions]
  )
  const groups = useMemo(() => adjustmentGroups(), [])
  const variants = useQuery({
    queryKey: keys.variants,
    queryFn: () => fetchVariants(),
    enabled: isOwner && open,
  })
  const parties = useQuery({
    queryKey: keys.parties,
    queryFn: fetchParties,
    enabled: isOwner && open,
  })
  const supplierOptions = (parties.data ?? [])
    .filter((party) => party.is_supplier)
    .map((party) => ({ value: party.id, label: party.display_name }))
  const periods = useQuery({
    queryKey: keys.openPeriods,
    queryFn: fetchOpenPeriods,
    enabled: isOwner && open,
  })
  // Corrections save at the shop's business date: preselect the one open
  // period that contains it, and keep it changeable.
  const today = useBusinessToday({ enabled: isOwner && open })
  const correctionDate = useTransactionDate(periodId, {})

  const buildPayload = () =>
    buildAdjustmentPayload({
      periodId,
      locationId,
      reason,
      note,
      lines,
      variants: (variants.data ?? []).map((item) => ({
        id: item.id,
        tracking_mode: item.tracking_mode,
      })),
    })
  let draftError: string | null = null
  try {
    buildPayload()
  } catch (error) {
    draftError = errorMessage(error, "Check the stock correction.")
  }

  // Set while a save is in flight and cleared once it is answered, so opening
  // the saved correction is not blocked while onSuccess still runs.
  const posting = useRef(false)
  const create = useMutation({
    mutationFn: (body: AdjustmentBody) => {
      posting.current = true
      return createAdjustment({ ...body, idempotency_key: nextAdjKey() })
    },
    onSuccess: async (saved) => {
      posting.current = false
      setOpen(false)
      setUncertain(false)
      setSubmitted(false)
      setSentBody(null)
      setFormError(null)
      setAdjKey(null)
      // The next correction starts as empty as a discarded one.
      setLocationId("")
      setReason("count_correction")
      setLines([emptyAdjustmentLine()])
      setNote("")
      setPeriodId("")
      resetPeriod()
      // Stock, ledger, Home totals and reports changed, not only the list.
      // The saved correction opens once the refreshed list holds its row,
      // so its sheet never shows the missing state first.
      const refreshed = await refreshAfterPosting(queryClient)
      onSearchChange({ adjustment: saved.id })
      if (refreshed) toast.success("Stock correction saved.")
      else
        toast.warning(
          "Stock correction saved. Reload the page to see the latest details."
        )
    },
    onError: (error) => {
      posting.current = false
      const definite =
        error instanceof ApiRequestError &&
        error.status >= 400 &&
        error.status < 500
      // A definite rejection recorded nothing: the next save gets a new
      // key. Earlier uncertainty is kept, since that attempt may have
      // committed.
      if (definite && !uncertain) {
        setAdjKey(null)
        setSentBody(null)
      }
      setUncertain((current) => current || !definite)
      setFormError(errorMessage(error, "Could not save the stock correction."))
    },
  })
  const busy = create.isPending || uncertain

  const {
    markTouched: markPeriodTouched,
    reset: resetPeriod,
    isDefault: periodIsDefault,
  } = useDefaultPeriod({
    periods: periods.data,
    effectiveDate: today,
    value: periodId,
    onChange: setPeriodId,
    locked: busy,
  })

  useRetainedPostingGuard(() => posting.current || uncertain)

  if (!isOwner) {
    return (
      <div className="flex min-w-0 flex-col gap-6">
        <WorkspaceToolbar
          titleBand
          title="Stock corrections"
          phoneTitle="Corrections"
          titleIcon={Settings02Icon}
        />
        <PermissionAlert ownerOnly action="make stock corrections" />
      </div>
    )
  }

  const submit = () => {
    if (create.isPending) return
    setSubmitted(true)
    if (uncertain && sentBody) {
      // The identical retry: same body, same key.
      create.mutate(sentBody)
      return
    }
    let body: AdjustmentBody
    try {
      body = buildPayload()
    } catch {
      setFormError(null)
      return
    }
    setFormError(null)
    setSentBody(body)
    create.mutate(body)
  }

  const updateLine = (index: number, next: (line: DraftLine) => DraftLine) =>
    setLines((current) =>
      current.map((row, rowIndex) => (rowIndex === index ? next(row) : row))
    )
  const variantOf = (line: DraftLine) =>
    variants.data?.find((item) => item.id === line.variant_id)
  const isSerialized = (line: DraftLine) =>
    variantOf(line)?.tracking_mode === "serialized"

  const currentLocation = locations.current
  // An empty choice means the shop's current location.
  const currentLocationName = currentLocation
    ? locationLabel(currentLocation)
    : "This shop"
  const correctionLocationId = locationId || currentLocation?.id || ""

  const allRows = list.data ?? []
  const itemCount = lines.filter((line) => line.variant_id !== "").length
  const noteMissing = reason === "other" && note.trim() === ""
  // An automatic period, reason and blank line are not edits.
  const dirty = Boolean(
    itemCount > 0 ||
    locationId ||
    note.trim() ||
    reason !== "count_correction" ||
    (periodId && !periodIsDefault)
  )
  const discardDraft = () => {
    setLocationId("")
    setReason("count_correction")
    setNote("")
    setLines([emptyAdjustmentLine()])
    setPeriodId("")
    resetPeriod()
    setSubmitted(false)
    setFormError(null)
  }
  const footerText = `${
    itemCount > 0 ? `${itemCount} ${itemCount === 1 ? "item" : "items"} · ` : ""
  }Saving changes stock and accounts and can't be undone.`

  return (
    <DatabaseRegisterPage
      definition={{
        title: "Stock corrections",
        icon: Settings02Icon,
        moreLabel: "More stock correction actions",
        noun: ["stock correction", "stock corrections"],
        views: {
          storageKey: ADJUSTMENT_VIEWS_STORAGE_KEY,
          defaults: DEFAULT_ADJUSTMENT_VIEWS,
          firstGroup: "reason",
        },
        columns,
        filters,
        groups,
        rowId: adjustmentRowId,
        rowLabel: (row) => adjustmentRowLabel(row, locationName),
        face: (row) => adjustmentFace(row, locationName),
        search: {
          label: "Search stock corrections",
          placeholder: "Find reason, note or location",
        },
        source: {
          kind: "client",
          rows: list.data,
          status: list,
          // The chips (Direction keeps zero-value corrections in both
          // views); the typed rules, search and sort are the engine's.
          match: adjustmentInView,
          searchText: (row) => adjustmentSearchText(row, locationName),
        },
        empty: {
          icon: Settings02Icon,
          // A view's own filters are the view; the search narrows it.
          words: ({ searched }) =>
            allRows.length === 0
              ? {
                  title: "No stock corrections yet",
                  description:
                    "Saved corrections appear here with their document.",
                  filtered: false,
                }
              : searched
                ? {
                    title: "No matching stock corrections",
                    description: "Try another reason, note or location.",
                    filtered: true,
                  }
                : {
                    title: "No stock corrections in this view",
                    description: "Try another view or clear its filters.",
                    filtered: false,
                  },
        },
        loadError: {
          title: "Could not load stock corrections",
          recovery: "Check the connection and try again.",
        },
      }}
      // The create flag is handled above, so it opens the correction form.
      url={{
        search: { ...search, create: undefined },
        onChange: onSearchChange,
        onPush: onSearchPush,
      }}
      legacy={ADJUSTMENT_LEGACY_LINKS}
      record={{
        key: "adjustment",
        layoutStorageKey: ADJUSTMENT_LAYOUT_STORAGE_KEY,
        fullPage: "in-place",
        render: (slot) => (
          <AdjustmentSheet
            views={slot.views}
            adjustmentId={slot.id}
            row={slot.row ?? allRows.find((row) => row.id === slot.id)}
            list={list}
            locationName={locationName}
            onClose={slot.onClose}
            sheetLayout={slot.sheetLayout}
            presentation={slot.presentation}
            onBack={slot.onBack}
            ids={slot.ids}
            onSwitch={slot.onSwitch}
          />
        ),
      }}
      newRecord={{
        allowed: isOwner,
        label: "New correction",
        start: () => setOpen(true),
        inLanes: false,
        saved: "Stock correction saved.",
      }}
      moreActions={[
        {
          label: "Start stock count",
          icon: Task01Icon,
          render: <Link to="/stocktakes" search={{ create: true }} />,
        },
        {
          label: "Stock history",
          icon: PackageReceive01Icon,
          render: <Link to="/stock-movements" />,
        },
      ]}
    >
      <RecordAddSheet
        open={open}
        onOpenChange={setOpen}
        title="New stock correction"
        icon={Settings02Icon}
        wide
        dirty={dirty}
        onDiscard={discardDraft}
        // An unconfirmed outcome holds the sheet open for the identical retry.
        pending={busy}
        showMobileClose={!busy}
        form={{
          onSubmit: (event) => {
            event.preventDefault()
            submit()
          },
          noValidate: true,
        }}
        footer={
          <RecordAddFooter summary={footerText}>
            <Button type="submit" disabled={create.isPending}>
              {create.isPending ? "Saving…" : "Save correction"}
            </Button>
          </RecordAddFooter>
        }
      >
        <div className="contents" onKeyDown={keepEnterFromPosting}>
          <RecordSections>
            {formError && uncertain ? (
              // An earlier attempt may have saved: never say it did not.
              <Alert variant="warning">
                <AlertTitle>
                  We couldn't confirm the stock correction was saved
                </AlertTitle>
                <AlertDescription>
                  {formError} {UNCERTAIN_OUTCOME_MESSAGE}
                </AlertDescription>
              </Alert>
            ) : formError ? (
              <Alert variant="destructive">
                <AlertTitle>Not saved</AlertTitle>
                <AlertDescription>{formError}</AlertDescription>
              </Alert>
            ) : submitted && draftError ? (
              <Alert variant="destructive">
                <AlertTitle>Check the stock correction</AlertTitle>
                <AlertDescription>{draftError}</AlertDescription>
              </Alert>
            ) : null}
            <RecordFieldSection title="Correction">
              <RecordFieldRow label="Reason" htmlFor="adjust-reason">
                <AppSelect
                  id="adjust-reason"
                  value={reason}
                  onChange={setReason}
                  disabled={busy}
                  placeholder="Select reason"
                  options={REASON_PICKER_OPTIONS}
                />
              </RecordFieldRow>
              <RecordFieldRow label="Location" htmlFor="adjust-location">
                <AppSelect
                  id="adjust-location"
                  value={locationId}
                  onChange={(value) => {
                    setLocationId(value)
                    // Batches and devices belong to a location: pick them
                    // again.
                    setLines((current) =>
                      current.map((line) => ({
                        ...line,
                        device_id: "",
                        shortage_lots: [],
                      }))
                    )
                  }}
                  disabled={busy}
                  clearLabel={currentLocationName}
                  placeholder={currentLocationName}
                  options={locationOptions}
                />
                {locations.query.isError ? (
                  <FieldError>
                    Locations unavailable.{" "}
                    <Button
                      type="button"
                      variant="link"
                      size="inline-link"
                      onClick={() => void locations.query.refetch()}
                    >
                      Retry
                    </Button>
                  </FieldError>
                ) : null}
              </RecordFieldRow>
              <PostingDateRows
                date={correctionDate}
                idPrefix="adjust"
                pending={busy}
                showErrors={submitted}
                period={{
                  value: periodId,
                  onChange: (value) => {
                    markPeriodTouched()
                    setPeriodId(value)
                  },
                  periods: periods.data,
                  automatic: periodIsDefault,
                }}
              />
              {periods.isSuccess && periods.data.length === 0 ? (
                <FieldDescription>
                  No open accounting period. Open one in Accounting before
                  saving a stock correction.
                </FieldDescription>
              ) : null}
              <RecordFieldRow
                label={reason === "other" ? "Note (required)" : "Note"}
                htmlFor="adjust-note"
                invalid={submitted && noteMissing}
              >
                <Textarea
                  id="adjust-note"
                  placeholder="Add a note…"
                  className="min-h-14"
                  value={note}
                  disabled={busy}
                  required={reason === "other"}
                  aria-invalid={submitted && noteMissing}
                  onChange={(event) => setNote(event.target.value)}
                  maxLength={500}
                />
              </RecordFieldRow>
            </RecordFieldSection>
            <section aria-label="Items" className="flex min-w-0 flex-col gap-2">
              {variants.isError ? (
                <FieldError>
                  Items unavailable.{" "}
                  <Button
                    type="button"
                    variant="link"
                    size="inline-link"
                    onClick={() => void variants.refetch()}
                  >
                    Retry
                  </Button>
                </FieldError>
              ) : null}
              <AdjustmentDraftLinesTable
                lines={lines}
                variants={variants.data ?? []}
                variantsPending={variants.isPending}
                locationId={correctionLocationId}
                locked={busy}
                onUpdate={(id, next) =>
                  setLines((current) =>
                    current.map((line) => (line.id === id ? next(line) : line))
                  )
                }
                onAdd={() =>
                  setLines((current) => [...current, emptyAdjustmentLine()])
                }
                onRemove={(id) =>
                  setLines((current) =>
                    current.filter((line) => line.id !== id)
                  )
                }
                onReorder={setLines}
              />
            </section>
            {lines.map((line, index) =>
              isSerialized(line) ? null : Number(line.quantity_change) > 0 ? (
                <RecordFieldSection
                  key={line.id}
                  title={`Row ${index + 1} new batch (optional)`}
                >
                  <RecordFieldRow
                    label="Supplier batch"
                    htmlFor={`adjust-batch-${index}`}
                  >
                    <Input
                      id={`adjust-batch-${index}`}
                      aria-label={`Supplier batch row ${index + 1}`}
                      disabled={busy}
                      value={line.supplier_lot_code}
                      onChange={(event) =>
                        updateLine(index, (row) => ({
                          ...row,
                          supplier_lot_code: event.target.value,
                        }))
                      }
                    />
                  </RecordFieldRow>
                  <RecordFieldRow
                    label="Expiry"
                    htmlFor={`adjust-expiry-${index}`}
                  >
                    <DatePickerField
                      id={`adjust-expiry-${index}`}
                      label={`Expiry row ${index + 1}`}
                      externalLabel
                      placeholder="No expiry"
                      disabled={busy}
                      value={line.expiry_date}
                      onChange={(expiry_date) =>
                        updateLine(index, (row) => ({ ...row, expiry_date }))
                      }
                    />
                  </RecordFieldRow>
                  <RecordFieldRow
                    label="Batch supplier"
                    htmlFor={`adjust-supplier-${index}`}
                  >
                    <AppSelect
                      id={`adjust-supplier-${index}`}
                      disabled={busy}
                      value={line.supplier_id}
                      onChange={(supplier_id) =>
                        updateLine(index, (row) => ({
                          ...row,
                          supplier_id,
                        }))
                      }
                      placeholder={
                        parties.isPending ? "Loading suppliers…" : "No supplier"
                      }
                      clearLabel="No supplier"
                      options={supplierOptions}
                    />
                    {parties.isError ? (
                      <FieldDescription>
                        Suppliers could not be loaded. Reload the page to choose
                        one.
                      </FieldDescription>
                    ) : null}
                  </RecordFieldRow>
                </RecordFieldSection>
              ) : line.quantity_change.trim().startsWith("-") ? (
                <section
                  key={line.id}
                  aria-label={`Row ${index + 1} batches`}
                  className="flex min-w-0 flex-col gap-1"
                >
                  <ShortageLotEditor
                    idPrefix={`Shortage row ${index + 1}`}
                    variantId={line.variant_id}
                    locationId={correctionLocationId}
                    value={line.shortage_lots}
                    disabled={busy}
                    onChange={(shortage_lots) =>
                      updateLine(index, (row) => ({
                        ...row,
                        shortage_lots,
                      }))
                    }
                  />
                </section>
              ) : null
            )}
          </RecordSections>
        </div>
      </RecordAddSheet>
    </DatabaseRegisterPage>
  )
}
