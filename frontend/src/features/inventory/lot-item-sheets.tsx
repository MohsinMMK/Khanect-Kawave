import { useId, useState } from "react"
import { HugeiconsIcon } from "@hugeicons/react"
import {
  Calendar03Icon,
  Clock01Icon,
  Location01Icon,
  Note01Icon,
  Package01Icon,
  Settings02Icon,
  Tag01Icon,
  UserIcon,
} from "@hugeicons/core-free-icons"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { toast } from "sonner"

import { AppSelect } from "@/components/app-select"
import { FormSheet } from "@/components/form-sheet"
import { errorMessage } from "@/components/form-utils"
import { IconTile } from "@/components/icon-tile"
import {
  RecordFieldRow,
  RecordFieldSection,
  RecordSections,
} from "@/components/record-profile"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { FieldError } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Switch } from "@/components/ui/switch"
import {
  attributeLot,
  fetchInventoryLocations,
  fetchLotSettings,
  fetchParties,
  fetchVariants,
  putLotSettings,
} from "@/lib/api"
import { isDefiniteRejection } from "@/lib/http"
import { useIdempotencyKey } from "@/lib/idempotency"
import { locationLabel } from "@/lib/location-label"
import { isQuantityString } from "@/lib/money"
import { UNCERTAIN_OUTCOME_MESSAGE } from "@/lib/plain-messages"
import { keys } from "@/lib/query-keys"
import { useBusinessMutation as useMutation } from "@/lib/use-business-mutation"
import { UnbatchedStock } from "./lot-unbatched-stock"

/**
 * The Batches & expiry page's two item tasks for an owner or accountant:
 * an item's batch settings, and assigning old stock to a batch. Opened from
 * the page's ⋯ menu they pick the item in the sheet; from a batch's sheet
 * they start on that batch's item.
 */

function SheetIcon({ icon }: { icon: typeof Tag01Icon }) {
  return (
    <IconTile size="sm" className="size-8">
      <HugeiconsIcon icon={icon} aria-hidden="true" className="size-5" />
    </IconTile>
  )
}

/** Batch-tracked items: only quantity items carry batches. */
function useQuantityItems(enabled: boolean) {
  const variants = useQuery({
    queryKey: keys.variants,
    queryFn: () => fetchVariants(),
    enabled,
  })
  const options = (variants.data ?? [])
    .filter((variant) => variant.tracking_mode === "quantity")
    .map((variant) => ({
      value: variant.id,
      label: `${variant.name} · ${variant.sku}`,
    }))
  return { variants, options }
}

type SettingsDraft = {
  lotTracking: boolean
  expiryTracking: boolean
  alertWindow: string
}
const DEFAULT_SETTINGS: SettingsDraft = {
  lotTracking: true,
  expiryTracking: false,
  alertWindow: "30",
}

/** An item's batch settings: track batches, expiry, and the alert window. */
export function LotSettingsSheet({
  open,
  variantId: startVariantId,
  onClose,
}: {
  open: boolean
  /** Starts on this item. */
  variantId?: string
  onClose: () => void
}) {
  const queryClient = useQueryClient()
  const itemId = useId()
  const trackingId = useId()
  const expiryId = useId()
  const windowId = useId()
  const itemErrorId = useId()
  const windowErrorId = useId()
  const [variantId, setVariantId] = useState("")
  const [draft, setDraft] = useState<SettingsDraft>(DEFAULT_SETTINGS)
  const [hydratedFrom, setHydratedFrom] = useState<string | null>(null)
  const [submitted, setSubmitted] = useState(false)
  const [started, setStarted] = useState(false)
  if (open && !started) {
    setStarted(true)
    if (startVariantId) setVariantId(startVariantId)
  }
  const items = useQuantityItems(open)
  const settings = useQuery({
    queryKey: keys.lotSettings(variantId || null),
    queryFn: () => fetchLotSettings(variantId),
    enabled: open && variantId !== "",
  })
  // Show the item's saved settings, so changing one field never sends
  // stale values for the others.
  const hydrationKey = settings.data
    ? `${variantId}:${settings.dataUpdatedAt}`
    : null
  if (hydrationKey && hydrationKey !== hydratedFrom && settings.data) {
    setHydratedFrom(hydrationKey)
    setDraft({
      lotTracking: settings.data.lot_tracking,
      expiryTracking: settings.data.expiry_tracking,
      alertWindow: String(settings.data.alert_window_days),
    })
  }
  const windowDays = Number(draft.alertWindow.trim())
  const itemError = submitted && !variantId ? "Choose the item." : null
  const windowError =
    submitted && (!/^\d+$/.test(draft.alertWindow.trim()) || windowDays > 365)
      ? "Enter 0 to 365 days."
      : null
  const save = useMutation({
    mutationFn: () =>
      putLotSettings(variantId, {
        lot_tracking: draft.lotTracking,
        expiry_tracking: draft.expiryTracking,
        alert_window_days: windowDays,
      }),
    onSuccess: () => {
      toast.success("Batch settings saved.")
      void queryClient.invalidateQueries({ queryKey: keys.lots })
      onClose()
    },
  })
  const ready = variantId !== "" && settings.isSuccess
  // Unsaved when the switches or window differ from the item's saved settings.
  const saved = ready ? settings.data : undefined
  const dirty =
    saved !== undefined &&
    (draft.lotTracking !== saved.lot_tracking ||
      draft.expiryTracking !== saved.expiry_tracking ||
      draft.alertWindow.trim() !== String(saved.alert_window_days))
  function reset() {
    setVariantId("")
    setDraft(DEFAULT_SETTINGS)
    setHydratedFrom(null)
    setSubmitted(false)
    setStarted(false)
    save.reset()
  }
  return (
    <FormSheet
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose()
      }}
      onCloseComplete={reset}
      title="Batch settings"
      headerLayout="record"
      titleLeading={<SheetIcon icon={Settings02Icon} />}
      size="profile"
      contentSizing="fill"
      mobileDrawerSize="tall"
      mobileClosePlacement="header"
      footerDensity="band"
      dirty={dirty}
      pending={save.isPending}
      form={{
        noValidate: true,
        onSubmit: (event) => {
          event.preventDefault()
          if (save.isPending) return
          setSubmitted(true)
          if (!variantId || !ready) return
          if (!/^\d+$/.test(draft.alertWindow.trim()) || windowDays > 365)
            return
          save.mutate()
        },
      }}
      footer={
        <div className="flex w-full min-w-0 items-center justify-between gap-3">
          <span className="min-w-0 truncate text-sm text-muted-foreground">
            Applies to this item from now on.
          </span>
          <Button
            type="submit"
            disabled={save.isPending || (variantId !== "" && !ready)}
          >
            {save.isPending ? "Saving…" : "Save settings"}
          </Button>
        </div>
      }
    >
      <RecordSections>
        <RecordFieldSection title="Item">
          <RecordFieldRow
            icon={Package01Icon}
            label="Item"
            htmlFor={itemId}
            labelWidth="wide"
            invalid={Boolean(itemError)}
          >
            <AppSelect
              id={itemId}
              value={variantId}
              onChange={(next) => {
                setVariantId(next)
                setHydratedFrom(null)
                setDraft(DEFAULT_SETTINGS)
              }}
              placeholder={
                items.variants.isPending ? "Loading items…" : "Choose item"
              }
              disabled={items.variants.isPending || items.variants.isError}
              options={items.options}
              aria-invalid={itemError ? true : undefined}
              aria-describedby={itemError ? itemErrorId : undefined}
            />
            {itemError ? (
              <FieldError id={itemErrorId}>{itemError}</FieldError>
            ) : null}
            {items.variants.isError ? (
              <FieldError>{errorMessage(items.variants.error)}</FieldError>
            ) : null}
          </RecordFieldRow>
        </RecordFieldSection>
        {variantId ? (
          <RecordFieldSection title="Tracking">
            {settings.isError ? (
              <FieldError>{errorMessage(settings.error)}</FieldError>
            ) : null}
            <RecordFieldRow
              icon={Tag01Icon}
              label="Track batches"
              htmlFor={trackingId}
              labelWidth="wide"
            >
              <Switch
                id={trackingId}
                checked={draft.lotTracking}
                disabled={!ready}
                onCheckedChange={(checked) =>
                  setDraft({ ...draft, lotTracking: checked })
                }
              />
            </RecordFieldRow>
            <RecordFieldRow
              icon={Calendar03Icon}
              label="Expiry tracking"
              htmlFor={expiryId}
              labelWidth="wide"
            >
              <Switch
                id={expiryId}
                checked={draft.expiryTracking}
                disabled={!ready}
                onCheckedChange={(checked) =>
                  setDraft({ ...draft, expiryTracking: checked })
                }
              />
            </RecordFieldRow>
            <RecordFieldRow
              icon={Clock01Icon}
              label="Alert window (days)"
              htmlFor={windowId}
              labelWidth="wide"
              invalid={Boolean(windowError)}
            >
              <Input
                id={windowId}
                value={draft.alertWindow}
                inputMode="numeric"
                disabled={!ready}
                aria-invalid={windowError ? true : undefined}
                aria-describedby={windowError ? windowErrorId : undefined}
                onChange={(event) =>
                  setDraft({ ...draft, alertWindow: event.target.value })
                }
              />
              {windowError ? (
                <FieldError id={windowErrorId}>{windowError}</FieldError>
              ) : null}
            </RecordFieldRow>
          </RecordFieldSection>
        ) : null}
        {save.isError ? (
          <Alert variant="destructive">
            <AlertTitle>Not saved</AlertTitle>
            <AlertDescription>
              {errorMessage(save.error, "Could not save.")}
            </AlertDescription>
          </Alert>
        ) : null}
      </RecordSections>
    </FormSheet>
  )
}

type AssignDraft = {
  variantId: string
  locationId: string
  supplierId: string
  batchNumber: string
  expiryDate: string
  quantity: string
  reason: string
}
const EMPTY_ASSIGN: AssignDraft = {
  variantId: "",
  locationId: "",
  supplierId: "",
  batchNumber: "",
  expiryDate: "",
  quantity: "",
  reason: "",
}

/** The first problem with each assign field, keyed by field. */
function assignProblems(
  draft: AssignDraft
): Partial<Record<keyof AssignDraft, string>> {
  const problems: Partial<Record<keyof AssignDraft, string>> = {}
  if (!draft.variantId) problems.variantId = "Choose the item."
  if (!draft.locationId) problems.locationId = "Choose the location."
  if (!draft.supplierId) problems.supplierId = "Choose the supplier."
  if (!draft.batchNumber.trim())
    problems.batchNumber = "Enter the batch number."
  if (!isQuantityString(draft.quantity) || Number(draft.quantity) <= 0)
    problems.quantity = "Enter a quantity above 0."
  if (!draft.reason.trim()) problems.reason = "Enter the reason."
  return problems
}

/**
 * Assigns stock already on hand, without a batch, to one batch. Total stock
 * is unchanged.
 */
export function LotAssignSheet({
  open,
  variantId: startVariantId,
  onClose,
}: {
  open: boolean
  /** Starts on this item. */
  variantId?: string
  onClose: () => void
}) {
  const queryClient = useQueryClient()
  const ids = {
    variantId: useId(),
    locationId: useId(),
    supplierId: useId(),
    batchNumber: useId(),
    expiryDate: useId(),
    quantity: useId(),
    reason: useId(),
  }
  const [draft, setDraft] = useState<AssignDraft>(EMPTY_ASSIGN)
  const [submitted, setSubmitted] = useState(false)
  const attrKey = useIdempotencyKey("lot-attr")
  // A lost response may have assigned the stock: keep the draft, its key
  // and its item until the retry settles it.
  const [uncertain, setUncertain] = useState(false)
  const [started, setStarted] = useState(false)
  if (open && !started) {
    setStarted(true)
    if (startVariantId && !uncertain) {
      if (startVariantId !== draft.variantId) attrKey.rotate()
      setDraft({ ...EMPTY_ASSIGN, variantId: startVariantId })
    }
  }
  const items = useQuantityItems(open)
  const locations = useQuery({
    queryKey: keys.inventoryLocations,
    queryFn: fetchInventoryLocations,
    enabled: open,
  })
  const parties = useQuery({
    queryKey: keys.parties,
    queryFn: fetchParties,
    enabled: open,
  })
  const problems = submitted ? assignProblems(draft) : {}
  const assign = useMutation({
    mutationFn: () =>
      attributeLot(draft.variantId, {
        idempotency_key: attrKey.key,
        location_id: draft.locationId,
        supplier_id: draft.supplierId,
        supplier_lot_code: draft.batchNumber.trim(),
        expiry_date: draft.expiryDate.trim() || null,
        quantity: draft.quantity.trim(),
        reason: draft.reason.trim(),
      }),
    onError: (error) => {
      if (!isDefiniteRejection(error)) setUncertain(true)
    },
    onSuccess: () => {
      setUncertain(false)
      toast.success("Stock assigned to the batch.")
      attrKey.rotate()
      void queryClient.invalidateQueries({ queryKey: keys.lots })
      onClose()
    },
  })
  const set = (field: keyof AssignDraft) => (value: string) =>
    setDraft((current) => ({ ...current, [field]: value }))
  const errorProps = (field: keyof AssignDraft) =>
    problems[field]
      ? { "aria-invalid": true, "aria-describedby": `${ids[field]}-error` }
      : {}
  const fieldError = (field: keyof AssignDraft) =>
    problems[field] ? (
      <FieldError id={`${ids[field]}-error`}>{problems[field]}</FieldError>
    ) : null
  const choicesError = items.variants.error ?? locations.error ?? parties.error
  function reset() {
    setStarted(false)
    if (uncertain) return
    setDraft(EMPTY_ASSIGN)
    setSubmitted(false)
    assign.reset()
  }
  const dirty = Object.values(draft).some((value) => value.trim() !== "")
  return (
    <FormSheet
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose()
      }}
      onCloseComplete={reset}
      title="Assign old stock to a batch"
      headerLayout="record"
      titleLeading={<SheetIcon icon={Tag01Icon} />}
      size="profile"
      contentSizing="fill"
      mobileDrawerSize="tall"
      mobileClosePlacement="header"
      footerDensity="band"
      dirty={dirty}
      pending={assign.isPending}
      form={{
        noValidate: true,
        onSubmit: (event) => {
          event.preventDefault()
          if (assign.isPending) return
          setSubmitted(true)
          if (Object.keys(assignProblems(draft)).length > 0) return
          assign.mutate()
        },
      }}
      footer={
        <div className="flex w-full min-w-0 items-center justify-between gap-3">
          <span className="min-w-0 truncate text-sm text-muted-foreground">
            Total stock is unchanged.
          </span>
          <Button type="submit" disabled={assign.isPending}>
            {assign.isPending ? "Saving…" : "Assign to batch"}
          </Button>
        </div>
      }
    >
      <RecordSections>
        <RecordFieldSection title="Stock">
          <RecordFieldRow
            icon={Package01Icon}
            label="Item"
            htmlFor={ids.variantId}
            labelWidth="wide"
            invalid={Boolean(problems.variantId)}
          >
            <AppSelect
              id={ids.variantId}
              value={draft.variantId}
              onChange={(next) => {
                // Another item is another command: it gets its own key.
                if (next !== draft.variantId) attrKey.rotate()
                set("variantId")(next)
              }}
              placeholder={
                items.variants.isPending ? "Loading items…" : "Choose item"
              }
              disabled={
                uncertain || items.variants.isPending || items.variants.isError
              }
              options={items.options}
              {...errorProps("variantId")}
            />
            {fieldError("variantId")}
          </RecordFieldRow>
          <RecordFieldRow
            icon={Location01Icon}
            label="Location"
            htmlFor={ids.locationId}
            labelWidth="wide"
            invalid={Boolean(problems.locationId)}
          >
            <AppSelect
              id={ids.locationId}
              value={draft.locationId}
              onChange={set("locationId")}
              placeholder="Choose location"
              options={(locations.data ?? [])
                .filter((location) => location.id !== "loc_transit")
                .map((location) => ({
                  value: location.id,
                  label: locationLabel(location),
                }))}
              {...errorProps("locationId")}
            />
            {fieldError("locationId")}
          </RecordFieldRow>
          <RecordFieldRow
            icon={Package01Icon}
            label="Quantity"
            htmlFor={ids.quantity}
            labelWidth="wide"
            invalid={Boolean(problems.quantity)}
          >
            <Input
              id={ids.quantity}
              value={draft.quantity}
              inputMode="decimal"
              autoComplete="off"
              onChange={(event) => set("quantity")(event.target.value)}
              {...errorProps("quantity")}
            />
            {fieldError("quantity")}
          </RecordFieldRow>
        </RecordFieldSection>
        {draft.variantId ? (
          <UnbatchedStock variantId={draft.variantId} showNone />
        ) : null}
        <RecordFieldSection title="Batch">
          <RecordFieldRow
            icon={UserIcon}
            label="Supplier"
            htmlFor={ids.supplierId}
            labelWidth="wide"
            invalid={Boolean(problems.supplierId)}
          >
            <AppSelect
              id={ids.supplierId}
              value={draft.supplierId}
              onChange={set("supplierId")}
              placeholder="Choose supplier"
              options={(parties.data ?? [])
                .filter((party) => party.is_supplier)
                .map((party) => ({
                  value: party.id,
                  label: party.display_name,
                }))}
              {...errorProps("supplierId")}
            />
            {fieldError("supplierId")}
          </RecordFieldRow>
          <RecordFieldRow
            icon={Tag01Icon}
            label="Batch number"
            htmlFor={ids.batchNumber}
            labelWidth="wide"
            invalid={Boolean(problems.batchNumber)}
          >
            <Input
              id={ids.batchNumber}
              value={draft.batchNumber}
              autoComplete="off"
              onChange={(event) => set("batchNumber")(event.target.value)}
              {...errorProps("batchNumber")}
            />
            {fieldError("batchNumber")}
          </RecordFieldRow>
          <RecordFieldRow
            icon={Calendar03Icon}
            label="Expiry date"
            htmlFor={ids.expiryDate}
            labelWidth="wide"
          >
            <Input
              id={ids.expiryDate}
              type="date"
              value={draft.expiryDate}
              onChange={(event) => set("expiryDate")(event.target.value)}
            />
          </RecordFieldRow>
          <RecordFieldRow
            icon={Note01Icon}
            label="Reason"
            htmlFor={ids.reason}
            labelWidth="wide"
            invalid={Boolean(problems.reason)}
          >
            <Input
              id={ids.reason}
              value={draft.reason}
              autoComplete="off"
              placeholder="Counted supplier cartons"
              onChange={(event) => set("reason")(event.target.value)}
              {...errorProps("reason")}
            />
            {fieldError("reason")}
          </RecordFieldRow>
        </RecordFieldSection>
        {choicesError ? (
          <FieldError>{errorMessage(choicesError)}</FieldError>
        ) : null}
        {assign.isError && uncertain ? (
          // An earlier attempt may have assigned the stock: never say it
          // did not.
          <Alert variant="warning">
            <AlertTitle>We couldn't confirm the stock was assigned</AlertTitle>
            <AlertDescription>
              {errorMessage(assign.error, "Could not assign the batch.")}{" "}
              {UNCERTAIN_OUTCOME_MESSAGE}
            </AlertDescription>
          </Alert>
        ) : assign.isError ? (
          <Alert variant="destructive">
            <AlertTitle>Not saved</AlertTitle>
            <AlertDescription>
              {errorMessage(assign.error, "Could not assign the batch.")}
            </AlertDescription>
          </Alert>
        ) : null}
      </RecordSections>
    </FormSheet>
  )
}
