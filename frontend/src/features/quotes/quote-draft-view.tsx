import type { Dispatch, SetStateAction } from "react"
import { HugeiconsIcon } from "@hugeicons/react"
import { ArrowLeft01Icon } from "@hugeicons/core-free-icons"

import { AppSelect } from "@/components/app-select"
import { ErrorAlert } from "@/components/query-state"
import { Button } from "@/components/ui/button"
import {
  Card,
  CardAction,
  CardContent,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"
import {
  Field,
  FieldDescription,
  FieldError,
  FieldLabel,
} from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import type { SalesWorkItem, SalesWorkKind } from "@/lib/types"
import { QuotePlanningHeader } from "./quote-planning-header"
import {
  blankLine,
  deviceLabel,
  stockItemPrerequisite,
  type DraftLine,
} from "./quote-lines"
import type { QuoteCatalog } from "./use-quote-catalog"

/** Draft editor for a new or edited planned sale. Saving posts nothing. */
export function QuoteDraftView({
  editing,
  kind,
  onKindChange,
  partyId,
  onPartyChange,
  onAddCustomer,
  memo,
  onMemoChange,
  lines,
  onLinesChange,
  catalog,
  canSave,
  saving,
  onSave,
  onBack,
  actionError,
}: {
  editing: SalesWorkItem | null
  kind: SalesWorkKind
  onKindChange: (kind: SalesWorkKind) => void
  partyId: string
  onPartyChange: (partyId: string) => void
  onAddCustomer: () => void
  memo: string
  onMemoChange: (memo: string) => void
  lines: DraftLine[]
  onLinesChange: Dispatch<SetStateAction<DraftLine[]>>
  catalog: QuoteCatalog
  canSave: boolean
  saving: boolean
  onSave: () => void
  onBack: () => void
  actionError: unknown
}) {
  const {
    variants,
    baseUnits,
    unitProfiles,
    devices,
    activeVariants,
    activeServices,
    variantById,
    variantNames,
    customers,
    stockCatalog,
    refreshCatalogChoices,
  } = catalog

  function patchLine(localId: string, patch: Partial<DraftLine>) {
    onLinesChange((current) =>
      current.map((line) =>
        line.local_id === localId ? { ...line, ...patch } : line
      )
    )
  }

  function selectItem(line: DraftLine, value: string) {
    if (line.kind === "accessory") {
      const item = variantById.get(value)
      patchLine(line.local_id, {
        variant_id: value,
        device_id: null,
        service_id: null,
        unit_price: item?.base_selling_price ?? "",
      })
    } else if (line.kind === "service") {
      const item = activeServices.find((service) => service.id === value)
      patchLine(line.local_id, {
        service_id: value,
        device_id: null,
        variant_id: null,
        unit_price: item?.base_selling_price ?? "",
      })
    } else {
      const item = (devices.data ?? []).find((device) => device.id === value)
      const variant = item ? variantById.get(item.variant_id) : undefined
      patchLine(line.local_id, {
        device_id: value,
        variant_id: null,
        service_id: null,
        quantity: "1",
        unit_price: variant?.base_selling_price ?? "",
      })
    }
  }

  return (
    <div className="flex min-w-0 flex-col gap-6">
      <QuotePlanningHeader
        title="Sales planning"
        description="Save work without posting stock or accounting. Prices and availability are checked again before acceptance."
        action={
          <Button
            type="button"
            aria-label="Save draft"
            size="header-action"
            onClick={onSave}
            disabled={!canSave || saving}
          >
            {saving ? (
              "Saving…"
            ) : (
              <>
                <span className="md:hidden">Save</span>
                <span className="hidden md:inline">Save draft</span>
              </>
            )}
          </Button>
        }
      />
      <div className="flex flex-wrap items-center gap-3">
        <Button
          type="button"
          variant="outline"
          size="icon"
          className="size-12 shrink-0 [&_svg]:size-6"
          aria-label="Back to planning"
          disabled={saving}
          onClick={onBack}
        >
          <HugeiconsIcon
            icon={ArrowLeft01Icon}
            aria-hidden="true"
            className="rtl:rotate-180"
          />
        </Button>
        <h2 className="font-heading text-xl font-semibold">
          {editing ? `Edit ${editing.work_number}` : "Plan a sale"}
        </h2>
        <Button
          type="button"
          variant="outline"
          onClick={refreshCatalogChoices}
          disabled={
            saving ||
            variants.isFetching ||
            baseUnits.isFetching ||
            unitProfiles.isFetching
          }
        >
          Refresh catalog choices
        </Button>
      </div>
      {actionError ? (
        <ErrorAlert error={actionError} title="Could not save draft" />
      ) : null}
      {variants.error || baseUnits.error || unitProfiles.error ? (
        <ErrorAlert
          error={variants.error || baseUnits.error || unitProfiles.error}
          title="Catalog choices unavailable"
          onRetry={refreshCatalogChoices}
        />
      ) : null}
      <Card className="@container">
        <CardContent>
          <div className="grid gap-5 @lg:grid-cols-2">
            <Field>
              <FieldLabel htmlFor="sales-work-kind">Document type</FieldLabel>
              <AppSelect
                id="sales-work-kind"
                value={kind}
                onChange={(value) => onKindChange(value as SalesWorkKind)}
                placeholder="Document type"
                options={[
                  { value: "held_cart", label: "Held cart" },
                  { value: "quotation", label: "Quotation" },
                  { value: "sales_order", label: "Sales order" },
                ]}
              />
            </Field>
            <Field>
              <FieldLabel htmlFor="sales-work-customer">Customer</FieldLabel>
              <div className="flex items-center gap-2">
                <div className="min-w-0 flex-1">
                  <AppSelect
                    id="sales-work-customer"
                    value={partyId}
                    onChange={onPartyChange}
                    placeholder="Walk-in customer"
                    options={customers.map((item) => ({
                      value: item.id,
                      label: item.display_name,
                    }))}
                  />
                </div>
                <Button type="button" variant="outline" onClick={onAddCustomer}>
                  Add customer
                </Button>
              </div>
              <FieldDescription>
                Choose a customer to allow on-account settlement.
              </FieldDescription>
            </Field>
            <Field className="@lg:col-span-2">
              <FieldLabel htmlFor="sales-work-memo">Memo</FieldLabel>
              <Textarea
                id="sales-work-memo"
                value={memo}
                onChange={(event) => onMemoChange(event.target.value)}
                maxLength={500}
              />
            </Field>
          </div>
        </CardContent>
      </Card>
      <div className="flex flex-col gap-3">
        {lines.map((line, index) => {
          const options =
            line.kind === "device"
              ? (devices.data ?? []).map((item) => ({
                  value: item.id,
                  label: deviceLabel(item, variantNames),
                }))
              : line.kind === "service"
                ? activeServices.map((item) => ({
                    value: item.id,
                    label: item.name,
                  }))
                : activeVariants
                    .filter((item) => item.tracking_mode === "quantity")
                    .map((item) => ({
                      value: item.id,
                      label: `${item.name} · ${item.sku}`,
                    }))
          const value =
            line.kind === "device"
              ? (line.device_id ?? "")
              : line.kind === "service"
                ? (line.service_id ?? "")
                : (line.variant_id ?? "")
          const prerequisite = stockItemPrerequisite(line, stockCatalog)
          return (
            <Card key={line.local_id} className="@container">
              <CardHeader className="items-center">
                <CardTitle>Line {index + 1}</CardTitle>
                <CardAction>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() =>
                      onLinesChange((current) =>
                        current.filter(
                          (item) => item.local_id !== line.local_id
                        )
                      )
                    }
                  >
                    Remove
                  </Button>
                </CardAction>
              </CardHeader>
              <CardContent>
                <div className="grid gap-4 @xl:grid-cols-2 @4xl:grid-cols-4">
                  <Field>
                    <FieldLabel htmlFor={`line-kind-${line.local_id}`}>
                      Item type
                    </FieldLabel>
                    <AppSelect
                      id={`line-kind-${line.local_id}`}
                      value={line.kind}
                      onChange={(value) =>
                        patchLine(line.local_id, {
                          kind: value as DraftLine["kind"],
                          device_id: null,
                          variant_id: null,
                          service_id: null,
                          quantity: "1",
                          unit_price: "",
                        })
                      }
                      options={[
                        { value: "accessory", label: "Stock item" },
                        { value: "device", label: "Serialized device" },
                        { value: "service", label: "Service" },
                      ]}
                      placeholder="Item type"
                    />
                  </Field>
                  <Field
                    className="@4xl:col-span-2"
                    data-invalid={Boolean(prerequisite)}
                  >
                    <FieldLabel htmlFor={`line-item-${line.local_id}`}>
                      Item
                    </FieldLabel>
                    <AppSelect
                      id={`line-item-${line.local_id}`}
                      value={value}
                      onChange={(next) => selectItem(line, next)}
                      placeholder="Choose item"
                      options={options}
                      aria-invalid={Boolean(prerequisite)}
                      aria-describedby={
                        prerequisite
                          ? `line-item-error-${line.local_id}`
                          : undefined
                      }
                    />
                    {prerequisite ? (
                      <FieldError id={`line-item-error-${line.local_id}`}>
                        {prerequisite}
                      </FieldError>
                    ) : null}
                  </Field>
                  <Field>
                    <FieldLabel htmlFor={`line-quantity-${line.local_id}`}>
                      Quantity
                    </FieldLabel>
                    <Input
                      id={`line-quantity-${line.local_id}`}
                      inputMode="decimal"
                      disabled={line.kind === "device"}
                      value={line.quantity ?? "1"}
                      onChange={(event) =>
                        patchLine(line.local_id, {
                          quantity: event.target.value,
                        })
                      }
                    />
                  </Field>
                  {line.kind === "accessory" ? (
                    <Field>
                      <FieldLabel htmlFor={`line-pack-${line.local_id}`}>
                        Selling unit
                      </FieldLabel>
                      <AppSelect
                        id={`line-pack-${line.local_id}`}
                        value={line.pack_version_id ?? ""}
                        onChange={(value) =>
                          patchLine(line.local_id, {
                            pack_version_id: value || null,
                          })
                        }
                        options={[
                          { value: "", label: "Base stock unit" },
                          ...((unitProfiles.data ?? [])
                            .find(
                              (profile) =>
                                profile.variant_id === line.variant_id
                            )
                            ?.packs.filter((pack) => pack.is_active)
                            .map((pack) => ({
                              value: pack.id,
                              label: `${pack.name} (${pack.symbol})`,
                            })) ?? []),
                        ]}
                        placeholder="Base stock unit"
                      />
                      <FieldDescription>
                        Quantity and price use selected pack; stock stays in
                        base unit.
                      </FieldDescription>
                    </Field>
                  ) : null}
                  <Field>
                    <FieldLabel htmlFor={`line-price-${line.local_id}`}>
                      Unit price
                    </FieldLabel>
                    <Input
                      id={`line-price-${line.local_id}`}
                      inputMode="decimal"
                      value={line.unit_price}
                      onChange={(event) =>
                        patchLine(line.local_id, {
                          unit_price: event.target.value,
                        })
                      }
                    />
                  </Field>
                </div>
              </CardContent>
            </Card>
          )
        })}
        <Button
          variant="outline"
          onClick={() => onLinesChange((current) => [...current, blankLine()])}
        >
          Add line
        </Button>
      </div>
    </div>
  )
}
