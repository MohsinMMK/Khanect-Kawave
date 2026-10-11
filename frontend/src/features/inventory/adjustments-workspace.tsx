import { useRetainedPostingGuard } from "@/components/command-palette/retained-posting-guard"
import { businessQueryKey } from "@/lib/session-runtime"
import { toast } from "sonner"
import { RecordPanel } from "@/components/ui/record-panel"
import {
  Empty,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
  EmptyDescription,
} from "@/components/ui/empty"
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible"
import { CenteredWorkspaceHeader } from "@/components/workspace-heading"
import { StepContinue, StepFlow, StepPanel } from "@/components/step-flow"
import { ButtonGroup } from "@/components/ui/button-group"
import { useEffect, useState } from "react"
import { buildAdjustmentPayload } from "./adjustment-request"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { useBusinessMutation as useMutation } from "@/lib/use-business-mutation"

import { MoneyText } from "@/components/money-text"
import { Link, useNavigate } from "@tanstack/react-router"
import { HugeiconsIcon } from "@hugeicons/react"
import {
  Add01Icon,
  File01Icon,
  MinusSignIcon,
} from "@hugeicons/core-free-icons"
import { SidebarTrigger } from "@/components/ui/sidebar"
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetDescription,
} from "@/components/ui/sheet"
import { Textarea } from "@/components/ui/textarea"
import { useIsMobile } from "@/hooks/use-mobile"
import { addQuantity, isQuantityString } from "@/lib/money"
import { PeriodField } from "@/components/period-field"
import { AppSelect } from "@/components/app-select"
import { QueryGate } from "@/components/query-state"
import { RecordsTable } from "@/components/records-table"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { useAuth } from "@/lib/auth"
import {
  createAdjustment,
  fetchAdjustments,
  fetchDevices,
  fetchInventoryLocations,
  fetchParties,
  fetchVariants,
  fetchOpenPeriods,
} from "@/lib/api"
import { ApiRequestError } from "@/lib/http"
import { newIdempotencyKey } from "@/lib/idempotency"
import { keys, refreshAfterPosting } from "@/lib/query-keys"
import { UNCERTAIN_OUTCOME_MESSAGE } from "@/lib/plain-messages"
import { locationLabel } from "@/lib/location-label"
import { utcToQatarWall } from "@/lib/qatar"
import { useDefaultPeriod } from "@/lib/use-default-period"
import { ShortageLotEditor, type ShortageLotRow } from "./shortage-lot-editor"

const REASONS = [
  { value: "count_correction", label: "Counted stock was wrong" },
  { value: "damage", label: "Damage" },
  { value: "loss", label: "Loss" },
  { value: "found_stock", label: "Found stock" },
  { value: "other", label: "Other (note required)" },
]

type DraftLine = {
  variant_id: string
  device_id: string
  quantity_change: string
  unit_cost: string
  supplier_lot_code: string
  expiry_date: string
  supplier_id: string
  shortage_lots: ShortageLotRow[]
}

const emptyLine = (): DraftLine => ({
  variant_id: "",
  device_id: "",
  quantity_change: "",
  unit_cost: "",
  supplier_lot_code: "",
  expiry_date: "",
  supplier_id: "",
  shortage_lots: [],
})

function requestErrorMessage(error: unknown, fallback: string) {
  if (error instanceof ApiRequestError) return error.message
  if (error instanceof Error) return error.message
  return fallback
}

export function AdjustmentsWorkspace({
  createRequested = false,
}: {
  createRequested?: boolean
}) {
  const { user } = useAuth()
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const mobile = useIsMobile()
  const [open, setOpen] = useState(false)
  const [step, setStep] = useState(0)
  // An unconfirmed post may still have committed server-side. While set,
  // navigation counts as pending: Back, step changes and editing lock, and
  // Post stays available only as the identical retry with the same key.
  const [uncertain, setUncertain] = useState(false)
  useEffect(() => {
    if (!createRequested || user?.role !== "owner") return
    let active = true
    queueMicrotask(() => {
      if (!active) return
      // An unconfirmed post may still have committed: land back on Review
      // so the only way forward is the identical retry with the same key.
      setStep(uncertain ? 2 : 0)
      setOpen(true)
      void navigate({
        to: "/adjustments",
        search: { create: undefined },
        replace: true,
      })
    })
    return () => {
      active = false
    }
  }, [createRequested, navigate, uncertain, user?.role])
  const [reviewedPayload, setReviewedPayload] = useState<Omit<
    Parameters<typeof createAdjustment>[0],
    "idempotency_key"
  > | null>(null)
  const [postedDocument, setPostedDocument] = useState<string | null>(null)
  const [periodId, setPeriodId] = useState("")
  const [locationId, setLocationId] = useState("")
  const [reason, setReason] = useState("count_correction")
  const [note, setNote] = useState("")
  // The note lives behind "More details": hidden until the Other reason
  // requires it, the note holds a value, or posting complains about it.
  const [noteOpen, setNoteOpen] = useState(false)
  const noteRequired = reason === "other"
  const noteExpanded = noteOpen || noteRequired || note.trim() !== ""
  const noteNeedsLatch = noteRequired || note.trim() !== ""
  /* oxlint-disable react/set-state-in-effect -- latch More details open once the Other reason or a value reveals it */
  useEffect(() => {
    if (noteNeedsLatch) setNoteOpen(true)
  }, [noteNeedsLatch])
  /* oxlint-enable react/set-state-in-effect */
  const [lines, setLines] = useState<DraftLine[]>([emptyLine()])
  const [formError, setFormError] = useState<string | null>(null)
  // The submitted key persists until the adjustment succeeds. If posting
  // commits but its response is lost, retrying unchanged inputs replays
  // instead of posting a second adjustment and GL document.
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
    enabled: user?.role === "owner",
  })
  const locations = useQuery({
    queryKey: keys.inventoryLocations,
    queryFn: fetchInventoryLocations,
    enabled: user?.role === "owner",
  })

  const variants = useQuery({
    queryKey: keys.variants,
    queryFn: () => fetchVariants(),
    enabled: user?.role === "owner" && open,
  })
  // Review names (never raw ids): the supplier free text resolves to a party
  // name when it matches a party id, and a known device id resolves to its
  // identifiers. Anything typed free-form falls back to the entered text.
  const parties = useQuery({
    queryKey: keys.parties,
    queryFn: fetchParties,
    enabled: user?.role === "owner" && open,
  })
  const devices = useQuery({
    queryKey: businessQueryKey(["devices", "adjustment-review"]),
    queryFn: () => fetchDevices(),
    enabled: user?.role === "owner" && open,
  })
  const periods = useQuery({
    queryKey: keys.openPeriods,
    queryFn: fetchOpenPeriods,
    enabled: user?.role === "owner" && open,
  })
  // Corrections post at today's Qatar date: preselect the one open period
  // that contains it, and keep it changeable.
  const [today] = useState(() => utcToQatarWall(new Date()).slice(0, 10))
  const { markTouched: markPeriodTouched } = useDefaultPeriod({
    periods: periods.data,
    effectiveDate: today,
    value: periodId,
    onChange: setPeriodId,
    locked: step > 0 || uncertain,
  })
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
  const prepareReview = () => {
    try {
      setReviewedPayload(buildPayload())
      setFormError(null)
      setStep(2)
    } catch (error) {
      setFormError(
        requestErrorMessage(error, "Check the stock correction details.")
      )
    }
  }
  const detailsValid =
    Boolean(periodId) && (reason !== "other" || note.trim() !== "")
  const detailsHint = !periodId
    ? "Choose an accounting period."
    : "Add a note for the Other reason."
  let linesValid = true
  try {
    buildPayload()
  } catch {
    linesValid = false
  }
  const create = useMutation({
    mutationFn: () => {
      if (!reviewedPayload)
        throw new Error("Review the stock correction before saving.")
      return createAdjustment({
        ...reviewedPayload,
        idempotency_key: nextAdjKey(),
      })
    },
    onSuccess: async (saved) => {
      setPostedDocument(saved.document_id)
      setOpen(false)
      setStep(0)
      setUncertain(false)
      setFormError(null)
      setAdjKey(null)
      setLines([emptyLine()])
      setNote("")
      // Stock, ledger, Home totals and reports changed, not only the list.
      void refreshAfterPosting(queryClient).then((refreshed) => {
        if (!refreshed)
          toast.warning(
            "Stock correction saved. Reload the page to see the latest details."
          )
      })
    },
    onError: (error) => {
      // A definite rejection resolves this attempt, but any earlier
      // uncertainty is retained: the first attempt may still have committed.
      setUncertain(
        (current) =>
          current ||
          !(
            error instanceof ApiRequestError &&
            error.status >= 400 &&
            error.status < 500
          )
      )
      setFormError(
        requestErrorMessage(error, "Could not save the stock correction.")
      )
    },
  })

  useRetainedPostingGuard(() => create.isPending || uncertain)
  useEffect(() => {
    if (!postedDocument) return
    const timer = window.setTimeout(() => {
      document.getElementById("adjustment-posted-title")?.focus()
    }, 0)
    return () => window.clearTimeout(timer)
  }, [postedDocument])

  if (user?.role !== "owner") {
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
  const supplierName = (id: string) =>
    parties.data?.find((item) => item.id === id)?.display_name ?? id
  const deviceLabel = (id: string) =>
    devices.data
      ?.find((item) => item.id === id)
      ?.identifiers.map((identifier) => identifier.value)
      .join(" · ") || id
  const documentLink = (id: string) =>
    id ? (
      <Link
        to="/documents/$documentId"
        params={{ documentId: id }}
        aria-label="View stock correction"
        className="inline-flex size-9 shrink-0 items-center justify-center rounded-md hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring"
      >
        <HugeiconsIcon icon={File01Icon} size={18} />
      </Link>
    ) : (
      <span>Unavailable</span>
    )
  return (
    <div className="flex min-w-0 flex-col gap-6">
      <CenteredWorkspaceHeader
        leading={<SidebarTrigger className="size-11 shrink-0 md:hidden" />}
        title={
          <>
            <span className="md:hidden">Stock corrections</span>
            <span className="hidden md:inline">Stock corrections</span>
          </>
        }
        trailing={
          <Button
            aria-label="New stock correction"
            className="ms-auto shrink-0"
            onClick={() => {
              // Reopening while the outcome is unconfirmed lands on Review:
              // the draft can only leave as the identical retry.
              setStep(uncertain ? 2 : 0)
              setOpen(true)
            }}
          >
            <HugeiconsIcon icon={Add01Icon} size={17} />
            <span className="md:hidden">New</span>
            <span className="hidden md:inline">New stock correction</span>
          </Button>
        }
      />
      {postedDocument && (
        <Alert>
          <AlertTitle
            id="adjustment-posted-title"
            tabIndex={-1}
            role="heading"
            aria-level={2}
          >
            Stock correction saved
          </AlertTitle>
          <AlertDescription>
            <Link
              className="underline"
              to="/documents/$documentId"
              params={{ documentId: postedDocument }}
            >
              View saved document
            </Link>
          </AlertDescription>
        </Alert>
      )}
      <Sheet
        open={open}
        onOpenChange={(next) => {
          if (!create.isPending && !uncertain) setOpen(next)
        }}
      >
        <SheetContent
          side={mobile ? "bottom" : "right"}
          variant={mobile ? "compact-fields" : "default"}
          showCloseButton={!create.isPending && !uncertain}
          className={mobile ? "max-h-[85dvh]" : "sm:max-w-[400px]"}
        >
          <SheetHeader variant="task">
            <SheetTitle variant="task">
              {step === 2 ? "Review stock correction" : "New stock correction"}
            </SheetTitle>
            <SheetDescription className="sr-only">
              Enter stock changes, review, then confirm. This cannot be undone.
            </SheetDescription>
          </SheetHeader>
          <div className="min-h-0 flex-1 overflow-y-auto px-5 pb-4">
            {formError ? (
              <Alert variant="destructive">
                <AlertTitle>Stock correction failed</AlertTitle>
                <AlertDescription>
                  {formError}
                  {uncertain && ` ${UNCERTAIN_OUTCOME_MESSAGE}`}
                </AlertDescription>
              </Alert>
            ) : null}

            <StepFlow
              step={step}
              onStepChange={(next) => {
                // Leaving review for editing (never while an outcome is
                // unknown) releases the key, so a corrected adjustment posts
                // under a new one, as "Back to edit" already does.
                if (next < step && !uncertain) setAdjKey(null)
                setStep(next)
              }}
              pending={create.isPending || uncertain}
              steps={[
                {
                  title: "Location and reason",
                  description: "Choose where and why stock changes.",
                  valid: create.isPending || uncertain || detailsValid,
                  hint: detailsHint,
                  inlineNavigation: true,
                },
                {
                  title: "Items",
                  description: "Enter the stock going in or out.",
                  valid: create.isPending || uncertain || linesValid,
                  hint: "Enter at least one valid item and quantity change.",
                  inlineNavigation: true,
                },
                {
                  title: "Review",
                  description: "Check the stock correction before saving.",
                },
              ]}
              finalAction={
                <Button
                  disabled={create.isPending}
                  onClick={() => create.mutate()}
                >
                  {create.isPending ? "Saving…" : "Save stock correction"}
                </Button>
              }
            >
              <StepPanel step={2}>
                <div className="grid gap-5">
                  <Button
                    type="button"
                    variant="outline"
                    className="justify-self-start"
                    disabled={create.isPending || uncertain}
                    onClick={() => {
                      setStep(1)
                      setFormError(null)
                      setAdjKey(null)
                    }}
                  >
                    Back to edit
                  </Button>
                  <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-3 text-sm">
                    <dt className="text-muted-foreground">Accounting period</dt>
                    <dd>
                      {periods.data?.find((period) => period.id === periodId)
                        ?.name ?? periodId}
                    </dd>
                    <dt className="text-muted-foreground">Location</dt>
                    <dd>
                      {locationId
                        ? locationName(locationId)
                        : currentLocationName}
                    </dd>
                    <dt className="text-muted-foreground">Reason</dt>
                    <dd>{reasonName(reason)}</dd>
                    <dt className="text-muted-foreground">Note</dt>
                    <dd className="break-words">{note || "No note"}</dd>
                  </dl>
                  <div className="divide-y border-y">
                    {reviewedPayload?.lines.map((line, index) => (
                      <div key={index} className="py-4 text-sm">
                        <div className="flex justify-between gap-3">
                          <strong>
                            {variants.data?.find(
                              (item) => item.id === line.variant_id
                            )?.name ?? "Unknown item"}
                          </strong>
                          <span className="tabular-nums">
                            {line.quantity_change}
                          </span>
                        </div>
                        <p className="mt-1 text-xs text-muted-foreground">
                          {variants.data?.find(
                            (item) => item.id === line.variant_id
                          )?.sku ?? "Item code unavailable"}
                        </p>
                        {line.device_id && (
                          <p>Device: {deviceLabel(line.device_id)}</p>
                        )}
                        {line.unit_cost && <p>Unit cost: {line.unit_cost}</p>}
                        {line.supplier_lot_code && (
                          <p>Batch: {line.supplier_lot_code}</p>
                        )}
                        {line.expiry_date && <p>Expiry: {line.expiry_date}</p>}
                        {line.supplier_id && (
                          <p>Supplier: {supplierName(line.supplier_id)}</p>
                        )}
                        {line.shortage_lots?.map((lot, lotIndex) => (
                          <p key={lotIndex}>
                            Batch {lot.lot_id || "Batch not recorded"}:{" "}
                            {lot.quantity}
                          </p>
                        ))}
                      </div>
                    ))}
                  </div>
                  <Alert>
                    <AlertTitle>Saving is permanent</AlertTitle>
                    <AlertDescription>
                      Availability and the open accounting period are checked,
                      then stock and accounts are updated together. The final
                      value is confirmed after saving. There is no undo.
                    </AlertDescription>
                  </Alert>
                </div>
              </StepPanel>
              <StepPanel step={0}>
                <section className="flex flex-col gap-6">
                  <FieldGroup>
                    <PeriodField
                      id="adjust-period"
                      value={periodId}
                      onChange={(value) => {
                        markPeriodTouched()
                        setPeriodId(value)
                      }}
                    />
                    {periods.isSuccess && periods.data.length === 0 && (
                      <p className="text-xs text-muted-foreground">
                        No open accounting period. Open one in Accounting before
                        reviewing a stock correction.
                      </p>
                    )}
                    {locations.isError && (
                      <p className="text-xs text-destructive">
                        Locations unavailable.{" "}
                        <button
                          className="underline"
                          onClick={() => void locations.refetch()}
                        >
                          Retry
                        </button>
                      </p>
                    )}
                    <Field>
                      <FieldLabel htmlFor="adjust-location">
                        Location
                      </FieldLabel>
                      <AppSelect
                        id="adjust-location"
                        value={locationId}
                        onChange={(value) => {
                          setLocationId(value)
                          setLines((current) =>
                            current.map((line) => ({
                              ...line,
                              shortage_lots: [],
                            }))
                          )
                        }}
                        clearLabel={currentLocationName}
                        placeholder={currentLocationName}
                        options={locationOptions}
                      />
                    </Field>
                    <Field>
                      <FieldLabel htmlFor="adjust-reason">Reason</FieldLabel>
                      <AppSelect
                        id="adjust-reason"
                        value={reason}
                        onChange={setReason}
                        placeholder="Select reason"
                        options={REASONS}
                      />
                    </Field>
                  </FieldGroup>
                  <Collapsible open={noteExpanded} onOpenChange={setNoteOpen}>
                    <CollapsibleTrigger
                      render={
                        <Button type="button" variant="ghost" size="sm" />
                      }
                    >
                      More details
                    </CollapsibleTrigger>
                    <CollapsibleContent>
                      <Field>
                        <FieldLabel htmlFor="adjust-note">
                          Note
                          {reason === "other" ? " (required)" : " (optional)"}
                        </FieldLabel>
                        <Textarea
                          placeholder="Add a note…"
                          className="min-h-14 md:min-h-20"
                          id="adjust-note"
                          value={note}
                          onChange={(event) => setNote(event.target.value)}
                          maxLength={500}
                        />
                      </Field>
                    </CollapsibleContent>
                  </Collapsible>
                  <StepContinue />
                </section>
              </StepPanel>
              <StepPanel step={1}>
                <section className="flex flex-col gap-6">
                  {lines.map((line, index) => (
                    <div
                      key={index}
                      className="grid gap-3 border-t pt-4 md:gap-4 md:pt-5"
                    >
                      {lines.length > 1 ? (
                        <h2 className="font-semibold">Item {index + 1}</h2>
                      ) : null}
                      <Field>
                        <FieldLabel htmlFor={`variant-${index}`}>
                          Item
                        </FieldLabel>
                        <AppSelect
                          id={`variant-${index}`}
                          value={line.variant_id}
                          onChange={(value) =>
                            setLines((current) =>
                              current.map((row, rowIndex) =>
                                rowIndex === index
                                  ? { ...emptyLine(), variant_id: value }
                                  : row
                              )
                            )
                          }
                          placeholder={
                            variants.isPending
                              ? "Loading items…"
                              : "Choose item"
                          }
                          options={(variants.data ?? [])
                            .filter((item) => item.is_active)
                            .map((item) => ({
                              value: item.id,
                              label: `${item.name} · ${item.sku}`,
                            }))}
                        />
                        {variants.isError && (
                          <p className="text-xs text-destructive">
                            Items unavailable.{" "}
                            <button
                              className="underline"
                              onClick={() => void variants.refetch()}
                            >
                              Retry
                            </button>
                          </p>
                        )}
                      </Field>
                      <Field>
                        <FieldLabel htmlFor={`quantity-${index}`}>
                          Quantity change
                        </FieldLabel>{" "}
                        <ButtonGroup
                          className="w-full"
                          aria-label={`Quantity controls row ${index + 1}`}
                        >
                          <Button
                            variant="outline"
                            size="icon"
                            aria-label={`Decrease quantity row ${index + 1}`}
                            disabled={
                              !!line.quantity_change &&
                              !isQuantityString(line.quantity_change)
                            }
                            onClick={() =>
                              setLines((current) =>
                                current.map((row, rowIndex) =>
                                  rowIndex === index
                                    ? {
                                        ...row,
                                        quantity_change: addQuantity(
                                          row.quantity_change || "0",
                                          "-1"
                                        ),
                                        shortage_lots: [],
                                        unit_cost: "",
                                        supplier_lot_code: "",
                                        supplier_id: "",
                                        expiry_date: "",
                                      }
                                    : row
                                )
                              )
                            }
                          >
                            <HugeiconsIcon icon={MinusSignIcon} size={16} />
                          </Button>
                          <Input
                            id={`quantity-${index}`}
                            className="text-center"
                            aria-label={`Quantity change row ${index + 1}`}
                            placeholder="0"
                            inputMode="decimal"
                            value={line.quantity_change}
                            onChange={(event) =>
                              setLines((current) =>
                                current.map((row, rowIndex) =>
                                  rowIndex === index
                                    ? {
                                        ...row,
                                        quantity_change: event.target.value,
                                        shortage_lots: [],
                                        unit_cost: "",
                                        supplier_lot_code: "",
                                        supplier_id: "",
                                        expiry_date: "",
                                      }
                                    : row
                                )
                              )
                            }
                          />
                          <Button
                            variant="outline"
                            size="icon"
                            aria-label={`Increase quantity row ${index + 1}`}
                            disabled={
                              !!line.quantity_change &&
                              !isQuantityString(line.quantity_change)
                            }
                            onClick={() =>
                              setLines((current) =>
                                current.map((row, rowIndex) =>
                                  rowIndex === index
                                    ? {
                                        ...row,
                                        quantity_change: addQuantity(
                                          row.quantity_change || "0",
                                          "1"
                                        ),
                                        shortage_lots: [],
                                        unit_cost: "",
                                        supplier_lot_code: "",
                                        supplier_id: "",
                                        expiry_date: "",
                                      }
                                    : row
                                )
                              )
                            }
                          >
                            <HugeiconsIcon icon={Add01Icon} size={16} />
                          </Button>
                        </ButtonGroup>
                        <p className="text-xs text-muted-foreground">
                          Negative removes stock; positive adds stock.
                        </p>
                      </Field>
                      <details className="text-sm">
                        <summary className="cursor-pointer py-1 font-medium">
                          More stock details
                        </summary>
                        <div className="mt-4 grid gap-3">
                          {variants.data?.find(
                            (item) => item.id === line.variant_id
                          )?.tracking_mode === "serialized" ? (
                            <Field>
                              <FieldLabel>Device</FieldLabel>
                              <Input
                                aria-label={`Device row ${index + 1}`}
                                placeholder="Device (IMEI or serial)"
                                value={line.device_id}
                                onChange={(event) =>
                                  setLines((current) =>
                                    current.map((row, rowIndex) =>
                                      rowIndex === index
                                        ? {
                                            ...row,
                                            device_id: event.target.value,
                                          }
                                        : row
                                    )
                                  )
                                }
                              />
                            </Field>
                          ) : Number(line.quantity_change) > 0 ? (
                            <>
                              <Input
                                aria-label={`Unit cost row ${index + 1}`}
                                placeholder="Unit cost (added stock)"
                                inputMode="decimal"
                                value={line.unit_cost}
                                onChange={(event) =>
                                  setLines((current) =>
                                    current.map((row, rowIndex) =>
                                      rowIndex === index
                                        ? {
                                            ...row,
                                            unit_cost: event.target.value,
                                          }
                                        : row
                                    )
                                  )
                                }
                              />
                              <Input
                                aria-label={`Supplier batch row ${index + 1}`}
                                placeholder="Supplier batch (for extra stock)"
                                value={line.supplier_lot_code}
                                onChange={(event) =>
                                  setLines((current) =>
                                    current.map((row, rowIndex) =>
                                      rowIndex === index
                                        ? {
                                            ...row,
                                            supplier_lot_code:
                                              event.target.value,
                                          }
                                        : row
                                    )
                                  )
                                }
                              />
                              <Input
                                aria-label={`Expiry row ${index + 1}`}
                                placeholder="Expiry YYYY-MM-DD"
                                value={line.expiry_date}
                                onChange={(event) =>
                                  setLines((current) =>
                                    current.map((row, rowIndex) =>
                                      rowIndex === index
                                        ? {
                                            ...row,
                                            expiry_date: event.target.value,
                                          }
                                        : row
                                    )
                                  )
                                }
                              />
                              <Input
                                aria-label={`Batch supplier row ${index + 1}`}
                                placeholder="Batch supplier"
                                value={line.supplier_id}
                                onChange={(event) =>
                                  setLines((current) =>
                                    current.map((row, rowIndex) =>
                                      rowIndex === index
                                        ? {
                                            ...row,
                                            supplier_id: event.target.value,
                                          }
                                        : row
                                    )
                                  )
                                }
                              />
                            </>
                          ) : null}
                          {line.quantity_change.trim().startsWith("-") &&
                          variants.data?.find(
                            (item) => item.id === line.variant_id
                          )?.tracking_mode !== "serialized" ? (
                            <div className="sm:col-span-full">
                              <ShortageLotEditor
                                idPrefix={`Shortage row ${index + 1}`}
                                variantId={line.variant_id}
                                locationId={locationId}
                                value={line.shortage_lots}
                                onChange={(shortage_lots) =>
                                  setLines((current) =>
                                    current.map((row, rowIndex) =>
                                      rowIndex === index
                                        ? { ...row, shortage_lots }
                                        : row
                                    )
                                  )
                                }
                              />
                            </div>
                          ) : null}
                        </div>
                      </details>
                      {lines.length > 1 && (
                        <Button
                          type="button"
                          variant="outline"
                          onClick={() =>
                            setLines((current) =>
                              current.filter(
                                (_, rowIndex) => rowIndex !== index
                              )
                            )
                          }
                          disabled={lines.length === 1}
                        >
                          Remove
                        </Button>
                      )}
                    </div>
                  ))}
                  <div className="flex flex-wrap gap-2">
                    <Button
                      type="button"
                      variant="outline"
                      onClick={() =>
                        setLines((current) => [...current, emptyLine()])
                      }
                    >
                      <HugeiconsIcon icon={Add01Icon} size={16} />
                      Add another line
                    </Button>
                    <Button
                      type="button"
                      onClick={prepareReview}
                      disabled={!linesValid}
                    >
                      Review stock correction
                    </Button>
                  </div>
                </section>
              </StepPanel>
            </StepFlow>
          </div>
        </SheetContent>
      </Sheet>

      <QueryGate
        isPending={list.isPending}
        error={list.error}
        onRetry={() => list.refetch()}
        isRetrying={list.isFetching}
        errorTitle="Could not load stock corrections"
      >
        {!list.data?.length ? (
          <Empty kind="nothing-yet" className="min-h-64">
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <HugeiconsIcon icon={File01Icon} aria-hidden="true" />
              </EmptyMedia>
              <EmptyTitle>No stock corrections yet</EmptyTitle>
              <EmptyDescription>
                Saved stock corrections appear here with a link to their
                document.
              </EmptyDescription>
            </EmptyHeader>
          </Empty>
        ) : mobile ? (
          <div className="grid gap-2">
            {list.data?.map((row) => (
              <RecordPanel
                key={row.id}
                render={<article />}
                spacing="tight"
                className="flex items-center px-3 py-3"
              >
                <div className="min-w-0 flex-1">
                  <h2 className="text-sm font-medium">
                    {reasonName(row.reason_code)}
                  </h2>
                  <p className="mt-1 text-xs text-muted-foreground">
                    {locationName(row.location_id)} · {row.line_count}{" "}
                    {row.line_count === 1 ? "line" : "lines"}
                  </p>
                </div>
                <MoneyText value={row.value_total} />
                {documentLink(row.document_id)}
              </RecordPanel>
            ))}
          </div>
        ) : (
          <RecordPanel scroll="horizontal">
            <RecordsTable
              rows={list.data ?? []}
              caption="Saved stock corrections"
              emptyTitle="No stock corrections yet"
              emptyDescription="Saved stock corrections appear here with a link to their document."
              columns={[
                {
                  id: "reason",
                  header: "Reason",
                  cell: (row) => (
                    <span className="font-medium">
                      {reasonName(row.reason_code)}
                    </span>
                  ),
                },
                {
                  id: "note",
                  header: "Note",
                  wrap: true,
                  cell: (row) => row.note || "—",
                },
                {
                  id: "location",
                  header: "Location",
                  cell: (row) => locationName(row.location_id),
                },
                {
                  id: "lines",
                  header: "Lines",
                  numeric: true,
                  width: "compact",
                  cell: (row) => `${row.line_count}`,
                },
                {
                  id: "value",
                  header: "Value",
                  numeric: true,
                  width: "money",
                  cell: (row) => <MoneyText value={row.value_total} />,
                },
                {
                  id: "document",
                  header: "Document",
                  width: "compact",
                  cell: (row) => documentLink(row.document_id),
                },
              ]}
            />
          </RecordPanel>
        )}
      </QueryGate>
    </div>
  )
}
