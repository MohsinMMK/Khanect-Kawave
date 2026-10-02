import { businessQueryKey } from "@/lib/session-runtime"
import { RecordPanel } from "@/components/ui/record-panel"
import {
  Empty,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
  EmptyDescription,
} from "@/components/ui/empty"
import { CenteredWorkspaceHeader } from "@/components/workspace-heading"
import { ButtonGroup } from "@/components/ui/button-group"
import { useEffect, useState } from "react"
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
  SheetFooter,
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
  fetchInventoryLocations,
  fetchVariants,
  fetchOpenPeriods,
} from "@/lib/api"
import { ApiRequestError } from "@/lib/http"
import { newIdempotencyKey } from "@/lib/idempotency"
import { keys } from "@/lib/query-keys"
import { ShortageLotEditor, type ShortageLotRow } from "./shortage-lot-editor"

const REASONS = [
  { value: "count_correction", label: "Count correction" },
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
  useEffect(() => {
    if (!createRequested || user?.role !== "owner") return
    let active = true
    queueMicrotask(() => {
      if (!active) return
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
  }, [createRequested, navigate, user?.role])
  const [reviewing, setReviewing] = useState(false)
  const [reviewedPayload, setReviewedPayload] = useState<Omit<
    Parameters<typeof createAdjustment>[0],
    "idempotency_key"
  > | null>(null)
  const [uncertain, setUncertain] = useState(false)
  const [postedDocument, setPostedDocument] = useState<string | null>(null)
  const [periodId, setPeriodId] = useState("")
  const [locationId, setLocationId] = useState("")
  const [reason, setReason] = useState("count_correction")
  const [note, setNote] = useState("")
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
  const periods = useQuery({
    queryKey: keys.openPeriods,
    queryFn: fetchOpenPeriods,
    enabled: user?.role === "owner" && open,
  })
  const buildPayload = () => {
    if (!periodId) throw new Error("Choose an open period before posting.")
    if (reason === "other" && !note.trim())
      throw new Error("Add a note for Other.")
    const parsed: {
      variant_id: string
      device_id?: string
      quantity_change: string
      unit_cost?: string
      supplier_lot_code?: string
      expiry_date?: string
      supplier_id?: string
      shortage_lots?: { lot_id?: string | null; quantity: string }[]
    }[] = []
    lines.forEach((line, index) => {
      const rowNumber = index + 1
      const touched =
        line.variant_id.trim() !== "" ||
        line.device_id.trim() !== "" ||
        line.quantity_change.trim() !== "" ||
        line.unit_cost.trim() !== "" ||
        line.supplier_lot_code.trim() !== "" ||
        line.expiry_date.trim() !== "" ||
        line.supplier_id.trim() !== "" ||
        line.shortage_lots.some(
          (row) => row.lot_id.trim() !== "" || row.quantity.trim() !== ""
        )
      if (!touched) return
      if (!line.variant_id.trim() || !line.quantity_change.trim()) {
        throw new Error(
          `Row ${rowNumber} is incomplete: enter both variant and quantity change.`
        )
      }
      if (
        !isQuantityString(line.quantity_change) ||
        /^-?0(?:\.0+)?$/.test(line.quantity_change.trim())
      )
        throw new Error(
          `Row ${rowNumber}: enter a nonzero quantity with up to four decimals.`
        )
      const variant = variants.data?.find((item) => item.id === line.variant_id)
      if (
        variant?.tracking_mode === "serialized" &&
        (addQuantity(line.quantity_change, "1") !== "0.0000" ||
          !line.device_id.trim())
      )
        throw new Error(
          `Row ${rowNumber}: use a known device and quantity -1. Serialized surplus requires identifier-validated intake.`
        )
      const shortageRows = line.shortage_lots.filter(
        (row) => row.lot_id.trim() !== "" || row.quantity.trim() !== ""
      )
      for (const row of shortageRows) {
        if (!isQuantityString(row.quantity) || Number(row.quantity) <= 0) {
          throw new Error(
            `Row ${rowNumber} has a lot allocation without a quantity.`
          )
        }
      }
      if (shortageRows.length > 0) {
        const shortage = -Number(line.quantity_change.trim())
        if (!(shortage > 0)) {
          throw new Error(
            `Row ${rowNumber} allocates shortage lots on a non-shortage line.`
          )
        }
        const allocated = shortageRows.reduce(
          (sum, row) => addQuantity(sum, row.quantity.trim()),
          "0"
        )
        if (addQuantity(allocated, line.quantity_change.trim()) !== "0.0000") {
          throw new Error(
            `Row ${rowNumber} lot allocations (${shortageRows.map((row) => row.quantity.trim()).join(" + ") || "0"}) must sum to the shortage quantity (${String(shortage)}).`
          )
        }
      }
      parsed.push({
        variant_id: line.variant_id.trim(),
        device_id: line.device_id.trim() || undefined,
        quantity_change: line.quantity_change.trim(),
        unit_cost: line.unit_cost.trim() || undefined,
        supplier_lot_code: line.supplier_lot_code.trim() || undefined,
        expiry_date: line.expiry_date.trim() || undefined,
        supplier_id: line.supplier_id.trim() || undefined,
        shortage_lots:
          shortageRows.length > 0
            ? shortageRows.map((row) => ({
                lot_id: row.lot_id.trim() || null,
                quantity: row.quantity.trim(),
              }))
            : undefined,
      })
    })
    if (parsed.length === 0) {
      throw new Error("Enter at least one variant and quantity change.")
    }
    return {
      period_id: periodId,
      location_id: locationId || undefined,
      reason_code: reason,
      note: note.trim() || undefined,
      lines: parsed,
    }
  }
  const prepareReview = () => {
    try {
      setReviewedPayload(buildPayload())
      setFormError(null)
      setReviewing(true)
    } catch (error) {
      setFormError(requestErrorMessage(error, "Check adjustment details."))
    }
  }
  const create = useMutation({
    mutationFn: () => {
      if (!reviewedPayload)
        throw new Error("Review the adjustment before posting.")
      return createAdjustment({
        ...reviewedPayload,
        idempotency_key: nextAdjKey(),
      })
    },
    onSuccess: async (saved) => {
      setPostedDocument(saved.document_id)
      setOpen(false)
      setReviewing(false)
      setUncertain(false)
      setFormError(null)
      setAdjKey(null)
      setLines([emptyLine()])
      setNote("")
      await queryClient.invalidateQueries({
        queryKey: businessQueryKey(["inventory"]),
      })
      await queryClient.invalidateQueries({
        queryKey: businessQueryKey(["reports"]),
      })
      await queryClient.invalidateQueries({
        queryKey: businessQueryKey(["devices"]),
      })
      await queryClient.invalidateQueries({
        queryKey: businessQueryKey(["documents"]),
      })
    },
    onError: (error) => {
      setUncertain(
        !(
          error instanceof ApiRequestError &&
          error.status >= 400 &&
          error.status < 500
        )
      )
      setFormError(requestErrorMessage(error, "Could not post adjustment."))
    },
  })

  if (user?.role !== "owner") {
    return (
      <Alert>
        <AlertTitle>Adjustments are restricted</AlertTitle>
        <AlertDescription>
          Only the owner may post reasoned inventory adjustments. Cashiers have
          no access.
        </AlertDescription>
      </Alert>
    )
  }

  const locationOptions = (locations.data ?? [])
    .filter((location) => location.id !== "loc_transit")
    .map((location) => ({
      value: location.id,
      label: `${location.code} · ${location.name}`,
    }))

  const reasonName = (code: string) =>
    REASONS.find((item) => item.value === code)?.label ?? code
  const locationName = (id: string) =>
    locations.data?.find((item) => item.id === id)?.name ?? id
  const documentLink = (id: string) =>
    id ? (
      <Link
        to="/documents/$documentId"
        params={{ documentId: id }}
        aria-label="View adjustment document"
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
            <span className="md:hidden">Adjustments</span>
            <span className="hidden md:inline">Inventory adjustments</span>
          </>
        }
        trailing={
          <Button
            aria-label="New adjustment"
            className="ms-auto shrink-0"
            onClick={() => setOpen(true)}
          >
            <HugeiconsIcon icon={Add01Icon} size={17} />
            <span className="md:hidden">New</span>
            <span className="hidden md:inline">New adjustment</span>
          </Button>
        }
      />
      {postedDocument && (
        <Alert>
          <AlertTitle>Adjustment posted</AlertTitle>
          <AlertDescription>
            <Link
              className="underline"
              to="/documents/$documentId"
              params={{ documentId: postedDocument }}
            >
              View posted document
            </Link>
          </AlertDescription>
        </Alert>
      )}
      <Sheet
        open={open}
        onOpenChange={(next) => {
          if (!create.isPending) setOpen(next)
        }}
      >
        <SheetContent
          side={mobile ? "bottom" : "right"}
          variant={mobile ? "compact-fields" : "default"}
          showCloseButton={!create.isPending}
          className={mobile ? "max-h-[85dvh]" : "sm:max-w-[400px]"}
        >
          <SheetHeader variant="task">
            <SheetTitle variant="task">
              {reviewing ? "Review adjustment" : "New adjustment"}
            </SheetTitle>
            <SheetDescription className="sr-only">
              Enter stock changes, review, then confirm irreversible posting.
            </SheetDescription>
          </SheetHeader>
          <div className="min-h-0 flex-1 overflow-y-auto px-5 pb-4">
            {formError ? (
              <Alert variant="destructive">
                <AlertTitle>Adjustment failed</AlertTitle>
                <AlertDescription>
                  {formError}
                  {uncertain &&
                    " The outcome is unconfirmed. Retry unchanged to safely resolve it."}
                </AlertDescription>
              </Alert>
            ) : null}

            {reviewing ? (
              <div className="grid gap-5">
                <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-3 text-sm">
                  <dt className="text-muted-foreground">Period</dt>
                  <dd>
                    {periods.data?.find((period) => period.id === periodId)
                      ?.name ?? periodId}
                  </dd>
                  <dt className="text-muted-foreground">Location</dt>
                  <dd>
                    {locationId ? locationName(locationId) : "Current shop"}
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
                          )?.name ?? line.variant_id}
                        </strong>
                        <span className="tabular-nums">
                          {line.quantity_change}
                        </span>
                      </div>
                      <p className="mt-1 text-xs text-muted-foreground">
                        {variants.data?.find(
                          (item) => item.id === line.variant_id
                        )?.sku ?? line.variant_id}
                      </p>
                      {line.device_id && <p>Device: {line.device_id}</p>}
                      {line.unit_cost && <p>Unit cost: {line.unit_cost}</p>}
                      {line.supplier_lot_code && (
                        <p>Lot: {line.supplier_lot_code}</p>
                      )}
                      {line.expiry_date && <p>Expiry: {line.expiry_date}</p>}
                      {line.supplier_id && <p>Supplier: {line.supplier_id}</p>}
                      {line.shortage_lots?.map((lot, lotIndex) => (
                        <p key={lotIndex}>
                          Lot {lot.lot_id || "Legacy unattributed"}:{" "}
                          {lot.quantity}
                        </p>
                      ))}
                    </div>
                  ))}
                </div>
                <Alert>
                  <AlertTitle>Posting is permanent</AlertTitle>
                  <AlertDescription>
                    The server checks availability and the open period, then
                    records stock and accounting together. Final value is
                    confirmed after posting. There is no undo.
                  </AlertDescription>
                </Alert>
              </div>
            ) : (
              <section className="flex flex-col gap-6">
                <FieldGroup>
                  <PeriodField
                    id="adjust-period"
                    value={periodId}
                    onChange={setPeriodId}
                  />
                  {periods.isSuccess && periods.data.length === 0 && (
                    <p className="text-xs text-muted-foreground">
                      No open accounting period. Open a period in Finance before
                      reviewing an adjustment.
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
                    <FieldLabel htmlFor="adjust-location">Location</FieldLabel>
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
                      clearLabel="Current shop"
                      placeholder="Current shop"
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
                <Field>
                  <FieldLabel htmlFor="adjust-note">
                    Note{reason === "other" ? " (required)" : " (optional)"}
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
                {lines.map((line, index) => (
                  <div
                    key={index}
                    className="grid gap-3 border-t pt-4 md:gap-4 md:pt-5"
                  >
                    <h2 className="font-semibold">
                      {lines.length === 1
                        ? "Item line"
                        : `Item line ${index + 1}`}
                    </h2>
                    <Field>
                      <FieldLabel htmlFor={`variant-${index}`}>Item</FieldLabel>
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
                          variants.isPending ? "Loading items…" : "Choose item"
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
                        Advanced stock details
                      </summary>
                      <div className="mt-4 grid gap-3">
                        {variants.data?.find(
                          (item) => item.id === line.variant_id
                        )?.tracking_mode === "serialized" ? (
                          <Field>
                            <FieldLabel>Known device id</FieldLabel>
                            <Input
                              aria-label={`Device id row ${index + 1}`}
                              placeholder="Device id (serialized only)"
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
                              placeholder="Unit cost (empty-pool surplus)"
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
                              aria-label={`Supplier lot row ${index + 1}`}
                              placeholder="Supplier lot (surplus on lot-tracked)"
                              value={line.supplier_lot_code}
                              onChange={(event) =>
                                setLines((current) =>
                                  current.map((row, rowIndex) =>
                                    rowIndex === index
                                      ? {
                                          ...row,
                                          supplier_lot_code: event.target.value,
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
                              aria-label={`Lot supplier row ${index + 1}`}
                              placeholder="Lot supplier id"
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
                            current.filter((_, rowIndex) => rowIndex !== index)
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
                </div>
              </section>
            )}
          </div>
          <SheetFooter variant="task">
            {reviewing ? (
              <>
                <Button
                  disabled={create.isPending}
                  onClick={() => create.mutate()}
                >
                  {create.isPending ? "Posting…" : "Post adjustment"}
                </Button>
                <Button
                  variant="outline"
                  disabled={create.isPending || uncertain}
                  onClick={() => {
                    setReviewing(false)
                    setFormError(null)
                    setAdjKey(null)
                  }}
                >
                  Back to edit
                </Button>
              </>
            ) : (
              <Button onClick={prepareReview}>Review adjustment</Button>
            )}
          </SheetFooter>
        </SheetContent>
      </Sheet>

      <QueryGate
        isPending={list.isPending}
        error={list.error}
        onRetry={() => list.refetch()}
        isRetrying={list.isFetching}
        errorTitle="Could not load adjustments"
      >
        {!list.data?.length ? (
          <Empty className="min-h-64">
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <HugeiconsIcon icon={File01Icon} aria-hidden="true" />
              </EmptyMedia>
              <EmptyTitle>No adjustments yet</EmptyTitle>
              <EmptyDescription>
                Posted adjustments appear here with their document link.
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
              caption="Posted adjustments"
              emptyTitle="No adjustments yet"
              emptyDescription="Posted adjustments appear here with their document link."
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
