import { AppSelect } from "@/components/app-select"
import { SearchField } from "@/components/search-field"
import { Checkbox } from "@/components/ui/checkbox"
import { useEffect, useState } from "react"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { useBusinessMutation as useMutation } from "@/lib/use-business-mutation"

import { SimpleWorkspaceHeader } from "@/components/simple-workspace-header"
import { ErrorAlert, QueryGate } from "@/components/query-state"
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyTitle,
} from "@/components/ui/empty"
import { RecordsTable } from "@/components/records-table"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { Field, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { useAuth } from "@/lib/auth"
import {
  attributeLot,
  fetchLotAlerts,
  fetchLotBalances,
  fetchLotSettings,
  putLotSettings,
  fetchVariants,
  fetchInventoryLocations,
  fetchParties,
} from "@/lib/api"
import { ApiRequestError } from "@/lib/http"
import { useIdempotencyKey } from "@/lib/idempotency"
import { keys } from "@/lib/query-keys"
import type { Variant } from "@/lib/types"
import { locationLabel } from "@/lib/location-label"
import { displayQuantity } from "@/features/sales-documents/display-quantity"

function requestErrorMessage(error: unknown, fallback: string) {
  if (error instanceof ApiRequestError) return error.message
  if (error instanceof Error) return error.message
  return fallback
}

export function LotsWorkspace() {
  const { user } = useAuth()
  const queryClient = useQueryClient()
  const [variantId, setVariantId] = useState("")
  const [variantSearch, setVariantSearch] = useState("")
  const [loadedVariant, setLoadedVariant] = useState<Pick<
    Variant,
    "id" | "name" | "sku"
  > | null>(null)
  const activeVariant = loadedVariant?.id ?? null
  const [lotTracking, setLotTracking] = useState(true)
  const [expiryTracking, setExpiryTracking] = useState(false)
  const [alertWindow, setAlertWindow] = useState("30")
  const [attr, setAttr] = useState({
    location_id: "",
    supplier_id: "",
    supplier_lot_code: "",
    expiry_date: "",
    quantity: "",
    reason: "",
  })
  const [notice, setNotice] = useState<string | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const attrKey = useIdempotencyKey("lot-attr")

  const variants = useQuery({
    queryKey: keys.variants,
    queryFn: () => fetchVariants(),
  })
  // Local choice filter only: quantity variants (including inactive rows)
  // narrowed by name/SKU. Never refetches, never touches activeVariant.
  const quantityVariants = (variants.data ?? []).filter(
    (variant) => variant.tracking_mode === "quantity"
  )
  const normalizedSearch = variantSearch.trim().toLowerCase()
  const matchingVariants = normalizedSearch
    ? quantityVariants.filter(
        (variant) =>
          variant.name.toLowerCase().includes(normalizedSearch) ||
          variant.sku.toLowerCase().includes(normalizedSearch)
      )
    : quantityVariants
  // Keep the drafted option mounted when the filter hides it so BaseUI
  // never resets the draft via an unmount empty callback (till fix pattern).
  const draftedVariant = variantId
    ? quantityVariants.find((variant) => variant.id === variantId)
    : undefined
  const currentLoadedVariant = quantityVariants.find(
    (variant) => variant.id === activeVariant
  )
  const loadedIdentity = currentLoadedVariant ?? loadedVariant
  const visibleVariants =
    draftedVariant &&
    !matchingVariants.some((variant) => variant.id === draftedVariant.id)
      ? [draftedVariant, ...matchingVariants]
      : matchingVariants
  const locations = useQuery({
    queryKey: keys.inventoryLocations,
    queryFn: fetchInventoryLocations,
    enabled: activeVariant !== null,
  })
  // Balances without a location are summed across all locations.
  const batchLocation = (locationId: string | null) => {
    if (!locationId) return "All locations"
    const found = locations.data?.find((location) => location.id === locationId)
    return found ? locationLabel(found) : "Unknown location"
  }
  const suppliers = useQuery({
    queryKey: keys.parties,
    queryFn: fetchParties,
    enabled: activeVariant !== null,
  })
  const settings = useQuery({
    queryKey: keys.lotSettings(activeVariant),
    queryFn: () => fetchLotSettings(activeVariant as string),
    enabled: activeVariant !== null,
  })

  // Hydrate variant-scoped form state from loaded settings so editing one
  // field (e.g. only the alert window) never submits stale flags that would
  // silently drop expiry capture. Reset when switching variants.
  useEffect(() => {
    if (settings.data) {
      setLotTracking(settings.data.lot_tracking)
      setExpiryTracking(settings.data.expiry_tracking)
      setAlertWindow(String(settings.data.alert_window_days))
    } else {
      setLotTracking(true)
      setExpiryTracking(false)
      setAlertWindow("30")
    }
    setAttr({
      location_id: "",
      supplier_id: "",
      supplier_lot_code: "",
      expiry_date: "",
      quantity: "",
      reason: "",
    })
    setNotice(null)
    setProblem(null)
    attrKey.rotate()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeVariant, settings.data])
  const balances = useQuery({
    queryKey: keys.lotBalances(activeVariant),
    queryFn: () => fetchLotBalances(activeVariant as string),
    enabled: activeVariant !== null,
  })
  const alerts = useQuery({
    queryKey: keys.lotAlerts,
    queryFn: () => fetchLotAlerts(),
  })

  const saveSettings = useMutation({
    mutationFn: () =>
      putLotSettings(activeVariant as string, {
        lot_tracking: lotTracking,
        expiry_tracking: expiryTracking,
        alert_window_days: Number(alertWindow),
      }),
    onSuccess: () => {
      setNotice("Batch settings saved.")
      setProblem(null)
      void queryClient.invalidateQueries({ queryKey: keys.lots })
    },
    onError: (error) =>
      setProblem(requestErrorMessage(error, "Could not save.")),
  })

  const attribute = useMutation({
    mutationFn: () =>
      attributeLot(activeVariant as string, {
        idempotency_key: attrKey.key,
        location_id: attr.location_id.trim(),
        supplier_id: attr.supplier_id.trim(),
        supplier_lot_code: attr.supplier_lot_code.trim(),
        expiry_date: attr.expiry_date.trim() || null,
        quantity: attr.quantity.trim(),
        reason: attr.reason.trim(),
      }),
    onSuccess: () => {
      setNotice(
        "Old stock is now assigned to its batch. Total stock is unchanged."
      )
      setProblem(null)
      attrKey.rotate()
      void queryClient.invalidateQueries({ queryKey: keys.lots })
    },
    onError: (error) =>
      setProblem(requestErrorMessage(error, "Could not assign the batch.")),
  })

  const canEdit = user?.role === "owner" || user?.role === "accountant"

  return (
    <div className="flex min-w-0 flex-col gap-6">
      <SimpleWorkspaceHeader title="Batches & expiry" />
      {notice ? (
        <Alert>
          <AlertTitle>Done</AlertTitle>
          <AlertDescription>{notice}</AlertDescription>
        </Alert>
      ) : null}
      {problem ? (
        <Alert variant="destructive">
          <AlertTitle>Action needed</AlertTitle>
          <AlertDescription>{problem}</AlertDescription>
        </Alert>
      ) : null}

      <form
        className="grid min-w-0 gap-3 sm:flex sm:flex-wrap sm:items-end"
        onSubmit={(event) => {
          event.preventDefault()
          setNotice(null)
          setProblem(null)
          // Load only an id that still exists in the current catalog.
          setLoadedVariant(
            draftedVariant
              ? {
                  id: draftedVariant.id,
                  name: draftedVariant.name,
                  sku: draftedVariant.sku,
                }
              : null
          )
        }}
      >
        <Field className="min-w-0 flex-1">
          <FieldLabel htmlFor="lot-variant-search">Search items</FieldLabel>
          <SearchField
            id="lot-variant-search"
            placeholder="Search name or item code"
            value={variantSearch}
            onValueChange={setVariantSearch}
            disabled={variants.isPending || variants.isError}
            // Choice filter only: Enter here must not implicitly submit
            // Load. Explicit Load (button click or Enter on Load) still
            // applies the draft.
            onKeyDown={(event) => {
              if (event.key === "Enter") event.preventDefault()
            }}
          />
        </Field>
        <Field className="min-w-0 flex-1">
          <FieldLabel htmlFor="lot-variant">Item</FieldLabel>
          <AppSelect
            id="lot-variant"
            value={variantId}
            onChange={(next) => {
              // No clear affordance is offered, so an empty callback is
              // never a user clear: only the select primitive emits it
              // (e.g. the drafted option unmounting). Ignore it to keep
              // the retained draft; pass real picks through. If a refetch
              // removed the drafted variant, accept the clear so Load never
              // targets a nonexistent id.
              if (!next && draftedVariant) return
              setVariantId(next)
            }}
            placeholder={
              variants.isPending ? "Loading items…" : "Choose accessory"
            }
            disabled={variants.isPending || variants.isError}
            options={visibleVariants.map((variant) => ({
              value: variant.id,
              label: `${variant.name} · ${variant.sku}`,
            }))}
          />
        </Field>
        <Button className="shrink-0" type="submit" disabled={!draftedVariant}>
          Load
        </Button>
      </form>
      {normalizedSearch && matchingVariants.length === 0 ? (
        <p role="status" className="text-sm text-muted-foreground">
          No matching item for “{variantSearch.trim()}”. Clear the search to see
          all accessories.
        </p>
      ) : null}

      {variants.isError ? (
        <ErrorAlert
          title="Catalog unavailable"
          error={variants.error}
          onRetry={() => void variants.refetch()}
        />
      ) : null}
      {loadedIdentity ? (
        <div role="status" className="min-w-0 space-y-1 text-sm break-words">
          <p className="font-medium">
            Loaded item:{" "}
            <bdi>
              {loadedIdentity.name.trim() || "Item name unavailable"} ·{" "}
              {loadedIdentity.sku.trim() || "Item code unavailable"}
            </bdi>
          </p>
          {!currentLoadedVariant ? (
            <p className="text-muted-foreground">
              This loaded item is not in the current choices. Its settings and
              batches still apply. Choose an available item and use Load to
              switch.
            </p>
          ) : null}
          {draftedVariant && variantId !== activeVariant ? (
            <p className="text-muted-foreground">
              The selected item is not loaded. Choose Load to switch. Settings
              and batches still apply to the loaded item.
            </p>
          ) : null}
        </div>
      ) : null}
      {activeVariant ? (
        <QueryGate
          isPending={settings.isPending}
          error={settings.error}
          onRetry={() => settings.refetch()}
          errorTitle="Could not load batch settings"
        >
          <div className="flex min-w-0 flex-col gap-4">
            <h2 className="font-heading text-lg font-semibold">
              Item tracking
            </h2>
            <p className="text-sm text-muted-foreground">
              Current:{" "}
              {settings.data?.lot_tracking ? "lot-tracked" : "untracked"}
              {settings.data?.expiry_tracking ? ", expiry-tracked" : ""} (alert
              window {settings.data?.alert_window_days} days).
            </p>
            {canEdit ? (
              <form
                className="flex min-w-0 flex-wrap items-end gap-3"
                onSubmit={(event) => {
                  event.preventDefault()
                  saveSettings.mutate()
                }}
              >
                <Field orientation="horizontal" className="w-auto">
                  <Checkbox
                    id="lot-tracking"
                    checked={lotTracking}
                    onCheckedChange={setLotTracking}
                  />
                  <FieldLabel htmlFor="lot-tracking">Track batches</FieldLabel>
                </Field>
                <Field orientation="horizontal" className="w-auto">
                  <Checkbox
                    id="expiry-tracking"
                    checked={expiryTracking}
                    onCheckedChange={setExpiryTracking}
                  />
                  <FieldLabel htmlFor="expiry-tracking">
                    Expiry tracking
                  </FieldLabel>
                </Field>
                <Field>
                  <FieldLabel htmlFor="lot-window">
                    Alert window (days)
                  </FieldLabel>
                  <Input
                    id="lot-window"
                    value={alertWindow}
                    onChange={(event) => setAlertWindow(event.target.value)}
                    inputMode="numeric"
                  />
                </Field>
                <Button type="submit" disabled={saveSettings.isPending}>
                  Save settings
                </Button>
              </form>
            ) : null}
          </div>
        </QueryGate>
      ) : null}

      {activeVariant ? (
        <QueryGate
          isPending={balances.isPending}
          error={balances.error}
          onRetry={() => balances.refetch()}
          errorTitle="Could not load batches"
        >
          {(balances.data ?? []).length === 0 ? (
            <Empty kind="nothing-yet" className="min-h-48">
              <EmptyHeader>
                <EmptyTitle>No batches</EmptyTitle>
                <EmptyDescription>
                  Batches and stock on hold appear here.
                </EmptyDescription>
              </EmptyHeader>
            </Empty>
          ) : (
            <div className="min-w-0 overflow-x-auto">
              <RecordsTable
                rows={(balances.data ?? []).map((row, index) => ({
                  ...row,
                  id: row.lot_id ?? `legacy-${index}`,
                }))}
                caption="Batches"
                emptyTitle="No batches"
                emptyDescription="Batches and stock on hold appear here."
                columns={[
                  {
                    id: "lot",
                    header: "Supplier batch number",
                    cell: (row) =>
                      row.supplier_lot_code ?? "Batch not recorded",
                  },
                  {
                    id: "expiry",
                    header: "Expiry",
                    cell: (row) => row.expiry_date ?? "—",
                  },
                  {
                    id: "qty",
                    header: "Quantity",
                    cell: (row) => displayQuantity(row.quantity),
                  },
                  {
                    id: "location",
                    header: "Location",
                    cell: (row) =>
                      row.location_id === "loc_transit"
                        ? "In transit"
                        : batchLocation(row.location_id),
                  },
                  {
                    id: "sellable",
                    header: "Can sell?",
                    cell: (row) => (row.sellable ? "Yes" : "No"),
                  },
                  {
                    id: "quarantine",
                    header: "Problem",
                    cell: (row) =>
                      row.in_transit
                        ? "On its way (cannot sell)"
                        : row.quarantined
                          ? row.lot_id
                            ? "Expired"
                            : "Batch not recorded"
                          : "No",
                  },
                ]}
              />
            </div>
          )}
        </QueryGate>
      ) : null}

      {activeVariant && canEdit ? (
        <form
          className="grid min-w-0 gap-4 sm:grid-cols-2"
          onSubmit={(event) => {
            event.preventDefault()
            attribute.mutate()
          }}
        >
          <h2 className="font-heading text-lg font-semibold sm:col-span-2">
            Assign existing stock to a batch
          </h2>
          <Field>
            <FieldLabel htmlFor="lot-attr-location_id">Location</FieldLabel>
            <AppSelect
              id="lot-attr-location_id"
              value={attr.location_id}
              onChange={(value) => setAttr({ ...attr, location_id: value })}
              placeholder="Choose location"
              options={(locations.data ?? [])
                .filter((location) => location.id !== "loc_transit")
                .map((location) => ({
                  value: location.id,
                  label: locationLabel(location),
                }))}
            />
          </Field>
          <Field>
            <FieldLabel htmlFor="lot-attr-supplier_id">Supplier</FieldLabel>
            <AppSelect
              id="lot-attr-supplier_id"
              value={attr.supplier_id}
              onChange={(value) => setAttr({ ...attr, supplier_id: value })}
              placeholder="Choose supplier"
              options={(suppliers.data ?? [])
                .filter((party) => party.is_supplier)
                .map((party) => ({
                  value: party.id,
                  label: party.display_name,
                }))}
            />
          </Field>
          {locations.isError || suppliers.isError ? (
            <ErrorAlert
              title="Batch choices unavailable"
              error={locations.error ?? suppliers.error}
              onRetry={() => {
                void locations.refetch()
                void suppliers.refetch()
              }}
            />
          ) : null}
          {(
            [
              {
                key: "supplier_lot_code",
                label: "Supplier batch number",
                type: "text",
              },
              { key: "expiry_date", label: "Expiry date", type: "date" },
              { key: "quantity", label: "Quantity", type: "text" },
            ] as const
          ).map(({ key, label, type }) => (
            <Field key={key}>
              <FieldLabel htmlFor={`lot-attr-${key}`}>{label}</FieldLabel>
              <Input
                id={`lot-attr-${key}`}
                type={type}
                value={attr[key]}
                onChange={(event) =>
                  setAttr({ ...attr, [key]: event.target.value })
                }
              />
            </Field>
          ))}
          <Field className="sm:col-span-2">
            <FieldLabel htmlFor="lot-attr-reason">Reason</FieldLabel>
            <Input
              id="lot-attr-reason"
              value={attr.reason}
              onChange={(event) =>
                setAttr({ ...attr, reason: event.target.value })
              }
              placeholder="Counted supplier cartons against invoice…"
            />
          </Field>
          <Button
            type="submit"
            disabled={attribute.isPending}
            className="sm:col-span-2"
          >
            Assign old stock to a batch
          </Button>
        </form>
      ) : null}

      <QueryGate
        isPending={alerts.isPending}
        error={alerts.error}
        onRetry={() => alerts.refetch()}
        errorTitle="Could not load expiry alerts"
      >
        <section className="flex min-w-0 flex-col gap-3">
          <h2 className="font-heading text-lg font-semibold">Expiry alerts</h2>
          {(alerts.data ?? []).length === 0 ? (
            <Empty kind="nothing-yet" className="min-h-48">
              <EmptyHeader>
                <EmptyTitle>No expiring or expired batches</EmptyTitle>
                <EmptyDescription>
                  Batches nearing expiry appear here.
                </EmptyDescription>
              </EmptyHeader>
            </Empty>
          ) : (
            <RecordsTable
              rows={(alerts.data ?? []).map((row) => ({
                ...row,
                id: row.lot_id,
              }))}
              caption="Expiry alerts"
              emptyTitle="No expiring or expired batches"
              emptyDescription="Batches nearing expiry appear here."
              columns={[
                {
                  id: "lot",
                  header: "Supplier batch number",
                  cell: (row) => row.supplier_lot_code,
                },
                {
                  id: "sku",
                  header: "Item code",
                  cell: (row) => row.variant_sku ?? "—",
                },
                {
                  id: "expiry",
                  header: "Expiry",
                  cell: (row) => row.expiry_date ?? "—",
                },
                {
                  id: "qty",
                  header: "Quantity",
                  cell: (row) => displayQuantity(row.quantity),
                },
                { id: "status", header: "Status", cell: (row) => row.status },
              ]}
            />
          )}
        </section>
      </QueryGate>
    </div>
  )
}
