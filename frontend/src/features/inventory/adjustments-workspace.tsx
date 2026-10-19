import { useEffect, useState } from "react"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { Link, useNavigate } from "@tanstack/react-router"
import { toast } from "sonner"
import { HugeiconsIcon } from "@hugeicons/react"
import {
  Add01Icon,
  Calendar03Icon,
  Delete02Icon,
  DeliveryTruck01Icon,
  File01Icon,
  HelpCircleIcon,
  Location01Icon,
  MinusSignIcon,
  Note01Icon,
  Settings02Icon,
  Tag01Icon,
} from "@hugeicons/core-free-icons"

import { AppSelect } from "@/components/app-select"
import { useRetainedPostingGuard } from "@/components/command-palette/retained-posting-guard"
import { FormSheet } from "@/components/form-sheet"
import { PostingDateRows } from "@/components/posting-date-row"
import { QueryGate } from "@/components/query-state"
import {
  RecordFieldRow,
  RecordFieldSection,
  RecordSections,
} from "@/components/record-profile"
import { RecordsTable } from "@/components/records-table"
import { RegisterDisplayMenu } from "@/components/register-display-menu"
import { RegisterViewTabs } from "@/components/register-view-tabs"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Avatar, AvatarFallback } from "@/components/ui/avatar"
import { Button } from "@/components/ui/button"
import { ButtonGroup } from "@/components/ui/button-group"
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
import { Tabs } from "@/components/ui/tabs"
import { Textarea } from "@/components/ui/textarea"
import { WorkspaceToolbar } from "@/components/workspace-toolbar"
import {
  createAdjustment,
  fetchAdjustments,
  fetchInventoryLocations,
  fetchOpenPeriods,
  fetchVariants,
} from "@/lib/api"
import { useAuth } from "@/lib/auth"
import { ApiRequestError } from "@/lib/http"
import { newIdempotencyKey } from "@/lib/idempotency"
import { locationLabel } from "@/lib/location-label"
import { addQuantity, isQuantityString } from "@/lib/money"
import { UNCERTAIN_OUTCOME_MESSAGE } from "@/lib/plain-messages"
import { utcToQatarWall } from "@/lib/qatar"
import { keys, refreshAfterPosting } from "@/lib/query-keys"
import { useRegisterTabs } from "@/lib/register-preferences"
import { useBusinessMutation as useMutation } from "@/lib/use-business-mutation"
import { useDefaultPeriod } from "@/lib/use-default-period"
import { useTransactionDate } from "@/lib/use-transaction-date"
import { keepEnterFromPosting } from "@/lib/keep-enter-from-posting"
import { readSort, useRegisterColumns } from "@/lib/register-state"
import { registerFooter } from "@/components/records-table-notices"
import { useUrlSearchText } from "@/lib/use-url-search-text"
import {
  ADJUSTMENT_LAYOUT_STORAGE_KEY,
  AdjustmentSheet,
} from "./adjustment-register"
import { useInPlaceRecordPage } from "@/components/record-page-model"
import { useSheetLayout } from "@/components/record-sheet-model"
import { adjustmentColumns } from "./adjustment-register-columns"
import {
  ADJUSTMENT_COLUMN_IDS,
  ADJUSTMENT_SORT_KEYS,
  ADJUSTMENT_SORT_OPTIONS,
  ADJUSTMENT_TABS_STORAGE_KEY,
  ADJUSTMENT_VIEWS,
  DEFAULT_ADJUSTMENT_SORT,
  DEFAULT_ADJUSTMENT_TABS,
  OPTIONAL_ADJUSTMENT_COLUMNS,
  inAdjustmentView,
  type AdjustmentColumn,
  type AdjustmentSearch,
  type AdjustmentSortKey,
  type AdjustmentView,
  type OptionalAdjustmentColumn,
} from "./adjustment-register-model"
import { buildAdjustmentPayload } from "./adjustment-request"
import {
  matchesSearch,
  sortRows,
  useInventorySearch,
} from "./inventory-register"
import { ShortageLotEditor, type ShortageLotRow } from "./shortage-lot-editor"

const REASONS = [
  { value: "count_correction", label: "Counted stock was wrong" },
  { value: "damage", label: "Damage" },
  { value: "loss", label: "Loss" },
  { value: "found_stock", label: "Found stock" },
  { value: "other", label: "Other (note required)" },
]

type DraftLine = {
  /** Local row key only; never sent. */
  id: string
  variant_id: string
  device_id: string
  quantity_change: string
  unit_cost: string
  supplier_lot_code: string
  expiry_date: string
  supplier_id: string
  shortage_lots: ShortageLotRow[]
}

type LineRow = DraftLine & { index: number }

type AdjustmentBody = Omit<
  Parameters<typeof createAdjustment>[0],
  "idempotency_key"
>

let lineSequence = 0
const emptyLine = (): DraftLine => {
  lineSequence += 1
  return {
    id: `line-${lineSequence}`,
    variant_id: "",
    device_id: "",
    quantity_change: "",
    unit_cost: "",
    supplier_lot_code: "",
    expiry_date: "",
    supplier_id: "",
    shortage_lots: [],
  }
}

/** A quantity change drops the cost and batch details it decided. */
const withQuantity = (line: DraftLine, quantity_change: string): DraftLine => ({
  ...line,
  quantity_change,
  shortage_lots: [],
  unit_cost: "",
  supplier_lot_code: "",
  supplier_id: "",
  expiry_date: "",
})

function requestErrorMessage(error: unknown, fallback: string) {
  if (error instanceof ApiRequestError) return error.message
  if (error instanceof Error) return error.message
  return fallback
}

function CorrectionAvatar() {
  return (
    <Avatar>
      <AvatarFallback>
        <HugeiconsIcon icon={Settings02Icon} aria-hidden="true" />
      </AvatarFallback>
    </Avatar>
  )
}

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
  const adjustmentLayout = useSheetLayout(ADJUSTMENT_LAYOUT_STORAGE_KEY, {
    onPhones: true,
  })
  const adjustmentPage = useInPlaceRecordPage(search.adjustment)
  const pageOpen = adjustmentLayout.fullPage && Boolean(search.adjustment)
  const openAdjustment = (id: string) => {
    if (adjustmentLayout.fullPage && onSearchPush) {
      adjustmentPage.opened(id)
      onSearchPush({ adjustment: id })
    } else onSearchChange({ adjustment: id })
  }
  const closeAdjustment = () => onSearchChange({ adjustment: undefined })
  const [searchText, setSearchText] = useUrlSearchText(search.q ?? "", (q) =>
    onSearchChange({ q })
  )
  const view: AdjustmentView = search.view ?? "all"
  const setView = (next: AdjustmentView) =>
    onSearchChange({ view: next === "all" ? undefined : next })
  const tabs = useRegisterTabs(
    ADJUSTMENT_TABS_STORAGE_KEY,
    ADJUSTMENT_VIEWS,
    DEFAULT_ADJUSTMENT_TABS
  )
  const sort = readSort(
    search.sort,
    ADJUSTMENT_SORT_KEYS,
    DEFAULT_ADJUSTMENT_SORT
  )
  const setSort = (key: AdjustmentSortKey, direction: "asc" | "desc") => {
    const next = `${key}_${direction}` as const
    onSearchChange({
      sort: next === DEFAULT_ADJUSTMENT_SORT ? undefined : next,
    })
  }
  const registerColumns = useRegisterColumns<
    AdjustmentColumn,
    OptionalAdjustmentColumn
  >({
    storageKey: "kawave.adjustments",
    ids: ADJUSTMENT_COLUMN_IDS,
    optional: OPTIONAL_ADJUSTMENT_COLUMNS,
    onSort: (key, direction) => {
      if (direction) setSort(key as AdjustmentSortKey, direction)
      else onSearchChange({ sort: undefined })
    },
  })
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
  const [savedId, setSavedId] = useState<string | null>(null)
  const [periodId, setPeriodId] = useState("")
  const [locationId, setLocationId] = useState("")
  const [reason, setReason] = useState("count_correction")
  const [note, setNote] = useState("")
  const [lines, setLines] = useState<DraftLine[]>(() => [emptyLine()])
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
  const locations = useQuery({
    queryKey: keys.inventoryLocations,
    queryFn: fetchInventoryLocations,
    enabled: isOwner,
  })
  const variants = useQuery({
    queryKey: keys.variants,
    queryFn: () => fetchVariants(),
    enabled: isOwner && open,
  })
  const periods = useQuery({
    queryKey: keys.openPeriods,
    queryFn: fetchOpenPeriods,
    enabled: isOwner && open,
  })
  // Corrections save at today's Qatar date: preselect the one open period
  // that contains it, and keep it changeable.
  const [today] = useState(() => utcToQatarWall(new Date()).slice(0, 10))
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
    draftError = requestErrorMessage(error, "Check the stock correction.")
  }

  const create = useMutation({
    mutationFn: (body: AdjustmentBody) =>
      createAdjustment({ ...body, idempotency_key: nextAdjKey() }),
    onSuccess: async (saved) => {
      setSavedId(saved.id)
      setOpen(false)
      // The saved correction opens in its sheet once the refresh lists it.
      openAdjustment(saved.id)
      setUncertain(false)
      setSubmitted(false)
      setSentBody(null)
      setFormError(null)
      setAdjKey(null)
      setLines([emptyLine()])
      setNote("")
      // Stock, ledger, Home totals and reports changed, not only the list.
      void refreshAfterPosting(queryClient).then((refreshed) => {
        if (refreshed) toast.success("Stock correction saved.")
        else
          toast.warning(
            "Stock correction saved. Reload the page to see the latest details."
          )
      })
    },
    onError: (error) => {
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
      setFormError(
        requestErrorMessage(error, "Could not save the stock correction.")
      )
    },
  })
  const busy = create.isPending || uncertain

  const { markTouched: markPeriodTouched, isDefault: periodIsDefault } =
    useDefaultPeriod({
      periods: periods.data,
      effectiveDate: today,
      value: periodId,
      onChange: setPeriodId,
      locked: busy,
    })

  useRetainedPostingGuard(() => create.isPending || uncertain)

  if (!isOwner) {
    return (
      <Empty kind="read-only" className="min-h-64">
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <HugeiconsIcon icon={File01Icon} aria-hidden="true" />
          </EmptyMedia>
          <EmptyTitle>Stock corrections are restricted</EmptyTitle>
          <EmptyDescription>
            Only the owner can make stock corrections. Cashiers have no access.
          </EmptyDescription>
        </EmptyHeader>
      </Empty>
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
  const itemOptions = (variants.data ?? [])
    .filter((item) => item.is_active)
    .map((item) => ({ value: item.id, label: `${item.name} · ${item.sku}` }))

  const locationOptions = (locations.data ?? [])
    .filter((location) => location.id !== "loc_transit")
    .map((location) => ({
      value: location.id,
      label: locationLabel(location),
    }))
  const currentLocation = locations.data?.find(
    (location) => location.is_current
  )
  // An empty choice means the shop's current location.
  const currentLocationName = currentLocation
    ? locationLabel(currentLocation)
    : "This shop"

  const reasonName = (code: string) =>
    REASONS.find((item) => item.value === code)?.label ?? code
  const locationName = (id: string) => {
    const found = locations.data?.find((item) => item.id === id)
    return found ? locationLabel(found) : "Unknown location"
  }
  const reasonOptions = REASONS.map((item) => ({
    value: item.value,
    label: item.value === "other" ? "Other" : item.label,
  }))
  const allRows = list.data ?? []
  const viewRows = allRows.filter((row) => inAdjustmentView(view, row))
  const filteredRows = viewRows.filter(
    (row) =>
      (!search.reason || row.reason_code === search.reason) &&
      (!search.location || row.location_id === search.location) &&
      matchesSearch(searchText, [
        reasonName(row.reason_code),
        row.note,
        locationName(row.location_id),
      ])
  )
  const savedOrder = new Map(
    allRows.map((row, index) => [row.id, allRows.length - index])
  )
  const rows = sortRows(filteredRows, sort.direction, (row) =>
    sort.key === "saved"
      ? (savedOrder.get(row.id) ?? 0)
      : sort.key === "reason"
        ? reasonName(row.reason_code)
        : sort.key === "lines"
          ? row.line_count
          : Number(row.value_total)
  )
  const columnsById = adjustmentColumns({
    reasonName,
    locationName,
    onOpen: (row) => openAdjustment(row.id),
  })
  const columns = registerColumns.shownIds.map((id) => columnsById[id])
  const filtered = Boolean(
    searchText.trim() || search.reason || search.location
  )
  const clearFilters = () => {
    setSearchText("")
    onSearchChange({ q: undefined, reason: undefined, location: undefined })
  }
  const chips = [
    ...(search.reason
      ? [
          {
            key: "reason",
            kind: "Reason",
            label: reasonName(search.reason),
            clearLabel: "Clear reason filter",
            onClear: () => onSearchChange({ reason: undefined }),
          },
        ]
      : []),
    ...(search.location
      ? [
          {
            key: "location",
            kind: "Location",
            label: locationName(search.location),
            clearLabel: "Clear location filter",
            onClear: () => onSearchChange({ location: undefined }),
          },
        ]
      : []),
  ]
  const openedRow = allRows.find((row) => row.id === search.adjustment)
  const lineRows: LineRow[] = lines.map((line, index) => ({ ...line, index }))
  const itemCount = lines.filter((line) => line.variant_id !== "").length
  const noteMissing = reason === "other" && note.trim() === ""
  const footerText = `${
    itemCount > 0 ? `${itemCount} ${itemCount === 1 ? "item" : "items"} · ` : ""
  }Saving changes stock and accounts and can't be undone.`

  const adjustmentSheet = (
    <AdjustmentSheet
      row={openedRow}
      reasonName={reasonName}
      locationName={locationName}
      onClose={closeAdjustment}
      sheetLayout={adjustmentLayout}
      presentation={pageOpen ? "page" : "drawer"}
      onBack={() => adjustmentPage.back(closeAdjustment)}
    />
  )

  return (
    <>
      {pageOpen ? adjustmentSheet : null}
      <Tabs
        hidden={pageOpen}
        value={view}
        onValueChange={(value) => setView(value as AdjustmentView)}
        className="min-w-0"
      >
        <div className="flex min-w-0 flex-col gap-6">
          <WorkspaceToolbar
            title="Stock corrections"
            titleIcon={Settings02Icon}
            viewRow
            view={
              <RegisterViewTabs
                label="Stock correction views"
                views={ADJUSTMENT_VIEWS}
                tabs={tabs.tabs}
                active={view}
                onOpen={setView}
                onAdd={tabs.add}
                onRemove={tabs.remove}
              />
            }
            search={{
              id: "adjustment-search",
              label: "Search stock corrections",
              placeholder: "Find reason, note or location",
              shortPlaceholder: "Search",
              value: searchText,
              onValueChange: setSearchText,
            }}
            actions={
              <RegisterDisplayMenu<AdjustmentSortKey, OptionalAdjustmentColumn>
                sortKey={sort.key}
                direction={sort.direction}
                options={ADJUSTMENT_SORT_OPTIONS}
                onSortChange={setSort}
                columns={OPTIONAL_ADJUSTMENT_COLUMNS}
                hiddenColumns={registerColumns.hidden}
                onToggleColumn={registerColumns.toggle}
              />
            }
            filters={{
              appliedCount: (search.reason ? 1 : 0) + (search.location ? 1 : 0),
              onClear: () =>
                onSearchChange({ reason: undefined, location: undefined }),
              children: (
                <>
                  <Field>
                    <FieldLabel htmlFor="adjustment-reason-filter">
                      Reason
                    </FieldLabel>
                    <AppSelect
                      id="adjustment-reason-filter"
                      placeholder="Any reason"
                      clearLabel="Any reason"
                      value={search.reason ?? ""}
                      onChange={(value) =>
                        onSearchChange({ reason: value || undefined })
                      }
                      options={reasonOptions}
                    />
                  </Field>
                  <Field>
                    <FieldLabel htmlFor="adjustment-location-filter">
                      Location
                    </FieldLabel>
                    <AppSelect
                      id="adjustment-location-filter"
                      placeholder="Any location"
                      clearLabel="Any location"
                      value={search.location ?? ""}
                      onChange={(value) =>
                        onSearchChange({ location: value || undefined })
                      }
                      options={locationOptions}
                    />
                  </Field>
                </>
              ),
            }}
            chips={chips}
            moreLabel="More stock correction actions"
            moreActions={[
              {
                label: "Start stock count",
                render: <Link to="/stocktakes" search={{ create: true }} />,
              },
              {
                label: "Stock history",
                render: <Link to="/stock-movements" />,
              },
            ]}
            primaryAction={{
              label: "New correction",
              shortLabel: "New",
              onClick: () => setOpen(true),
            }}
          />
          <FormSheet
            open={open}
            onOpenChange={setOpen}
            title="New stock correction"
            headerLayout="record"
            titleLeading={<CorrectionAvatar />}
            size="full"
            contentSizing="fill"
            mobileDrawerSize="tall"
            mobileClosePlacement="header"
            footerDensity="band"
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
              <div className="flex w-full flex-wrap items-center justify-between gap-2">
                <p className="min-w-0 text-sm text-muted-foreground">
                  {footerText}
                </p>
                <Button type="submit" disabled={create.isPending}>
                  {create.isPending ? "Saving…" : "Save correction"}
                </Button>
              </div>
            }
          >
            <div className="contents" onKeyDown={keepEnterFromPosting}>
              <RecordSections>
                {formError ? (
                  <Alert variant="destructive">
                    <AlertTitle>Stock correction failed</AlertTitle>
                    <AlertDescription>
                      {formError}
                      {uncertain && ` ${UNCERTAIN_OUTCOME_MESSAGE}`}
                    </AlertDescription>
                  </Alert>
                ) : submitted && draftError ? (
                  <Alert variant="destructive">
                    <AlertTitle>Check the stock correction</AlertTitle>
                    <AlertDescription>{draftError}</AlertDescription>
                  </Alert>
                ) : null}
                <RecordFieldSection title="Correction">
                  <RecordFieldRow
                    icon={HelpCircleIcon}
                    label="Reason"
                    htmlFor="adjust-reason"
                    labelWidth="wide"
                  >
                    <AppSelect
                      id="adjust-reason"
                      value={reason}
                      onChange={setReason}
                      disabled={busy}
                      placeholder="Select reason"
                      options={REASONS}
                    />
                  </RecordFieldRow>
                  <RecordFieldRow
                    icon={Location01Icon}
                    label="Location"
                    htmlFor="adjust-location"
                    labelWidth="wide"
                  >
                    <AppSelect
                      id="adjust-location"
                      value={locationId}
                      onChange={(value) => {
                        setLocationId(value)
                        // Batches belong to a location: pick them again.
                        setLines((current) =>
                          current.map((line) => ({
                            ...line,
                            shortage_lots: [],
                          }))
                        )
                      }}
                      disabled={busy}
                      clearLabel={currentLocationName}
                      placeholder={currentLocationName}
                      options={locationOptions}
                    />
                    {locations.isError ? (
                      <p className="text-xs text-destructive">
                        Locations unavailable.{" "}
                        <button
                          type="button"
                          className="underline"
                          onClick={() => void locations.refetch()}
                        >
                          Retry
                        </button>
                      </p>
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
                    <p className="text-xs text-muted-foreground">
                      No open accounting period. Open one in Accounting before
                      saving a stock correction.
                    </p>
                  ) : null}
                  <RecordFieldRow
                    icon={Note01Icon}
                    label={reason === "other" ? "Note (required)" : "Note"}
                    htmlFor="adjust-note"
                    labelWidth="wide"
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
                <section
                  aria-label="Items"
                  className="flex min-w-0 flex-col gap-2"
                >
                  {variants.isError ? (
                    <p className="text-xs text-destructive">
                      Items unavailable.{" "}
                      <button
                        type="button"
                        className="underline"
                        onClick={() => void variants.refetch()}
                      >
                        Retry
                      </button>
                    </p>
                  ) : null}
                  <RecordsTable
                    rows={lineRows}
                    caption="Items to correct"
                    emptyTitle="No items yet"
                    emptyDescription="Add an item to correct its stock."
                    columns={[
                      {
                        id: "item",
                        header: "Item",
                        width: "identity",
                        cell: (row) => (
                          <div className="min-w-48">
                            <label
                              htmlFor={`variant-${row.index}`}
                              className="sr-only"
                            >
                              {`Item row ${row.index + 1}`}
                            </label>
                            <AppSelect
                              id={`variant-${row.index}`}
                              value={row.variant_id}
                              disabled={busy}
                              onChange={(value) =>
                                updateLine(row.index, (line) => ({
                                  ...emptyLine(),
                                  id: line.id,
                                  variant_id: value,
                                }))
                              }
                              placeholder={
                                variants.isPending
                                  ? "Loading items…"
                                  : "Choose item"
                              }
                              options={itemOptions}
                            />
                          </div>
                        ),
                      },
                      {
                        id: "quantity",
                        header: "Quantity change",
                        cell: (row) => (
                          <ButtonGroup
                            className="w-40"
                            aria-label={`Quantity controls row ${row.index + 1}`}
                          >
                            <Button
                              type="button"
                              variant="outline"
                              size="icon"
                              aria-label={`Decrease quantity row ${row.index + 1}`}
                              disabled={
                                busy ||
                                (!!row.quantity_change &&
                                  !isQuantityString(row.quantity_change))
                              }
                              onClick={() =>
                                updateLine(row.index, (line) =>
                                  withQuantity(
                                    line,
                                    addQuantity(
                                      line.quantity_change || "0",
                                      "-1"
                                    )
                                  )
                                )
                              }
                            >
                              <HugeiconsIcon
                                icon={MinusSignIcon}
                                aria-hidden="true"
                              />
                            </Button>
                            <Input
                              id={`quantity-${row.index}`}
                              className="text-center"
                              aria-label={`Quantity change row ${row.index + 1}`}
                              placeholder="0"
                              inputMode="decimal"
                              disabled={busy}
                              value={row.quantity_change}
                              onChange={(event) =>
                                updateLine(row.index, (line) =>
                                  withQuantity(line, event.target.value)
                                )
                              }
                            />
                            <Button
                              type="button"
                              variant="outline"
                              size="icon"
                              aria-label={`Increase quantity row ${row.index + 1}`}
                              disabled={
                                busy ||
                                (!!row.quantity_change &&
                                  !isQuantityString(row.quantity_change))
                              }
                              onClick={() =>
                                updateLine(row.index, (line) =>
                                  withQuantity(
                                    line,
                                    addQuantity(
                                      line.quantity_change || "0",
                                      "1"
                                    )
                                  )
                                )
                              }
                            >
                              <HugeiconsIcon
                                icon={Add01Icon}
                                aria-hidden="true"
                              />
                            </Button>
                          </ButtonGroup>
                        ),
                      },
                      {
                        id: "cost",
                        header: "Cost or device",
                        cell: (row) =>
                          isSerialized(row) ? (
                            <Input
                              aria-label={`Device row ${row.index + 1}`}
                              placeholder="IMEI or serial"
                              className="min-w-36"
                              disabled={busy}
                              value={row.device_id}
                              onChange={(event) =>
                                updateLine(row.index, (line) => ({
                                  ...line,
                                  device_id: event.target.value,
                                }))
                              }
                            />
                          ) : Number(row.quantity_change) > 0 ? (
                            <Input
                              aria-label={`Unit cost row ${row.index + 1}`}
                              placeholder="Unit cost"
                              inputMode="decimal"
                              className="min-w-28"
                              disabled={busy}
                              value={row.unit_cost}
                              onChange={(event) =>
                                updateLine(row.index, (line) => ({
                                  ...line,
                                  unit_cost: event.target.value,
                                }))
                              }
                            />
                          ) : (
                            <span className="text-muted-foreground">
                              Not needed
                            </span>
                          ),
                      },
                      {
                        id: "remove",
                        header: "Remove",
                        kind: "actions",
                        cell: (row) => (
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon"
                            aria-label={`Remove row ${row.index + 1}`}
                            disabled={busy || lines.length === 1}
                            onClick={() =>
                              setLines((current) =>
                                current.filter((line) => line.id !== row.id)
                              )
                            }
                          >
                            <HugeiconsIcon
                              icon={Delete02Icon}
                              aria-hidden="true"
                            />
                          </Button>
                        ),
                      },
                    ]}
                  />
                  <div>
                    <Button
                      type="button"
                      variant="outline"
                      disabled={busy}
                      onClick={() =>
                        setLines((current) => [...current, emptyLine()])
                      }
                    >
                      <HugeiconsIcon icon={Add01Icon} aria-hidden="true" />
                      Add another line
                    </Button>
                  </div>
                </section>
                {lines.map((line, index) =>
                  isSerialized(line) ? null : Number(line.quantity_change) >
                    0 ? (
                    <RecordFieldSection
                      key={line.id}
                      title={`Row ${index + 1} new batch (optional)`}
                    >
                      <RecordFieldRow
                        icon={Tag01Icon}
                        label="Supplier batch"
                        htmlFor={`adjust-batch-${index}`}
                        labelWidth="wide"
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
                        icon={Calendar03Icon}
                        label="Expiry"
                        htmlFor={`adjust-expiry-${index}`}
                        labelWidth="wide"
                      >
                        <Input
                          id={`adjust-expiry-${index}`}
                          aria-label={`Expiry row ${index + 1}`}
                          placeholder="YYYY-MM-DD"
                          disabled={busy}
                          value={line.expiry_date}
                          onChange={(event) =>
                            updateLine(index, (row) => ({
                              ...row,
                              expiry_date: event.target.value,
                            }))
                          }
                        />
                      </RecordFieldRow>
                      <RecordFieldRow
                        icon={DeliveryTruck01Icon}
                        label="Batch supplier"
                        htmlFor={`adjust-supplier-${index}`}
                        labelWidth="wide"
                      >
                        <Input
                          id={`adjust-supplier-${index}`}
                          aria-label={`Batch supplier row ${index + 1}`}
                          disabled={busy}
                          value={line.supplier_id}
                          onChange={(event) =>
                            updateLine(index, (row) => ({
                              ...row,
                              supplier_id: event.target.value,
                            }))
                          }
                        />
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
                        locationId={locationId}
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
          </FormSheet>

          <section
            aria-label="Stock corrections"
            className="flex min-w-0 flex-col gap-4 pt-4"
          >
            <QueryGate
              isPending={list.isPending}
              error={list.error}
              onRetry={() => list.refetch()}
              isRetrying={list.isFetching}
              errorTitle="Could not load stock corrections"
            >
              {rows.length === 0 ? (
                <Empty
                  kind={filtered ? "no-results" : "nothing-yet"}
                  className="min-h-64"
                >
                  <EmptyHeader>
                    <EmptyMedia variant="icon">
                      <HugeiconsIcon icon={File01Icon} aria-hidden="true" />
                    </EmptyMedia>
                    <EmptyTitle>
                      {filtered
                        ? "No matching stock corrections"
                        : "No stock corrections yet"}
                    </EmptyTitle>
                    <EmptyDescription>
                      {filtered
                        ? "Try another reason, note or location."
                        : "Saved stock corrections appear here with a link to their document."}
                    </EmptyDescription>
                  </EmptyHeader>
                  {filtered ? (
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
                  caption="Saved stock corrections"
                  emptyTitle="No stock corrections yet"
                  emptyDescription=""
                  onRowClick={(row) => openAdjustment(row.id)}
                  // The correction just saved stays selected until another opens.
                  selectedRowId={search.adjustment ?? savedId ?? undefined}
                  sort={sort}
                  columnMenu={registerColumns.menu}
                  columnFit
                  pinFirstColumn
                  footer={registerFooter(rows.length, {
                    one: "stock correction",
                    many: "stock corrections",
                  })}
                />
              )}
            </QueryGate>
          </section>
          {pageOpen ? null : adjustmentSheet}
        </div>
      </Tabs>
    </>
  )
}
