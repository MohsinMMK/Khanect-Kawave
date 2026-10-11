import { businessQueryKey } from "@/lib/session-runtime"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { useBusinessMutation as useMutation } from "@/lib/use-business-mutation"
import { useState } from "react"
import { toast } from "sonner"

import { AppSelect } from "@/components/app-select"
import { FormSheet } from "@/components/form-sheet"
import { errorMessage } from "@/components/form-utils"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import {
  Field,
  FieldDescription,
  FieldGroup,
  FieldLabel,
  FieldLegend,
  FieldSet,
} from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import {
  fetchCatalogBaseUnits,
  fetchProductTrims,
  updateVariant,
} from "@/lib/api"
import { keys } from "@/lib/query-keys"
import type { Variant } from "@/lib/types"
import { variantWrite } from "./catalog-utils"

export function VariantEditSheet({
  variant,
  onClose,
}: {
  variant: Variant
  onClose: () => void
}) {
  const client = useQueryClient()
  const [draft, setDraft] = useState(() => variantWrite(variant))
  const optionParts = variant.name.match(
    /^(\d+(?:\.\d+)?)\s*(GB|TB)\s*[·-]?\s*(.*)$/i
  )
  const [color, setColor] = useState(optionParts?.[3] ?? "")
  const [capacity, setCapacity] = useState(optionParts?.[1] ?? "")
  const [capacityUnit, setCapacityUnit] = useState(
    optionParts?.[2]?.toUpperCase() ?? "GB"
  )
  const invalidCapacity = Boolean(
    capacity && (!/^\d+(?:\.\d+)?$/.test(capacity) || Number(capacity) <= 0)
  )
  function setOptionName(
    nextColor: string,
    nextCapacity: string,
    nextUnit: string
  ) {
    const name = [
      nextCapacity.trim() ? `${nextCapacity.trim()} ${nextUnit}` : "",
      nextColor.trim(),
    ]
      .filter(Boolean)
      .join(" · ")
    setDraft((current) => ({ ...current, name }))
  }
  const [error, setError] = useState<string | null>(null)
  const baseUnits = useQuery({
    queryKey: keys.catalogBaseUnits,
    queryFn: fetchCatalogBaseUnits,
  })
  const trims = useQuery({
    queryKey: businessQueryKey(["catalog", "trims", variant.product_id]),
    queryFn: () => fetchProductTrims(variant.product_id),
  })
  const dirty = JSON.stringify(draft) !== JSON.stringify(variantWrite(variant))
  const save = useMutation({
    mutationFn: () =>
      updateVariant(variant.id, {
        ...draft,
        name: draft.name.trim(),
        sku: draft.sku.trim(),
        barcode: draft.barcode?.trim() || null,
      }),
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: keys.variants })
      toast.success("Item updated")
      onClose()
    },
    onError: (cause) => setError(errorMessage(cause)),
  })
  const formId = `edit-variant-${variant.id}`
  return (
    <FormSheet
      motion="layered"
      open
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
      title="Edit item"
      size="lg"
      contentSizing="content"
      desktopContentSizing="fill"
      mobileClosePlacement="header"
      dirty={dirty}
      pending={save.isPending}
      form={{
        id: formId,
        onSubmit: (event) => {
          event.preventDefault()
          if (
            dirty &&
            !save.isPending &&
            draft.name.trim() &&
            draft.sku.trim() &&
            !invalidCapacity
          ) {
            setError(null)
            save.mutate()
          }
        },
      }}
      footer={(requestClose) => (
        <div className="flex gap-2">
          <Button
            variant="outline"
            className="flex-1"
            onClick={requestClose}
            disabled={save.isPending}
          >
            Back to profile
          </Button>
          <Button
            form={formId}
            type="submit"
            className="flex-1"
            disabled={
              !dirty ||
              !draft.name.trim() ||
              !draft.sku.trim() ||
              invalidCapacity ||
              save.isPending
            }
          >
            Save item
          </Button>
        </div>
      )}
    >
      <FieldGroup>
        <FieldSet>
          <FieldLegend>Item</FieldLegend>
          <FieldDescription>
            Color and capacity belong to this item. Product specifications are
            shared across its items.
          </FieldDescription>
          <FieldGroup>
            <Field>
              <FieldLabel htmlFor="variant-edit-name">Item name</FieldLabel>
              <Input
                id="variant-edit-name"
                value={draft.name}
                onChange={(event) =>
                  setDraft({ ...draft, name: event.target.value })
                }
                placeholder="256 GB · Black"
              />
            </Field>
            {variant.required_identifier_kind === "imei" || optionParts ? (
              <FieldGroup layout="responsive-two-column">
                <Field>
                  <FieldLabel htmlFor="variant-edit-color">Color</FieldLabel>
                  <Input
                    id="variant-edit-color"
                    value={color}
                    onChange={(event) => {
                      setColor(event.target.value)
                      setOptionName(event.target.value, capacity, capacityUnit)
                    }}
                  />
                </Field>
                <Field data-invalid={invalidCapacity}>
                  <FieldLabel htmlFor="variant-edit-storage">
                    Storage
                  </FieldLabel>
                  <FieldLabel
                    htmlFor="variant-edit-storage-unit"
                    className="sr-only"
                  >
                    Storage unit
                  </FieldLabel>
                  <div className="flex gap-2">
                    <Input
                      id="variant-edit-storage"
                      inputMode="decimal"
                      aria-invalid={invalidCapacity}
                      value={capacity}
                      onChange={(event) => {
                        setCapacity(event.target.value)
                        setOptionName(color, event.target.value, capacityUnit)
                      }}
                    />
                    <AppSelect
                      id="variant-edit-storage-unit"
                      placeholder="Unit"
                      value={capacityUnit}
                      onChange={(value) => {
                        setCapacityUnit(value)
                        setOptionName(color, capacity, value)
                      }}
                      options={[
                        { value: "GB", label: "GB" },
                        { value: "TB", label: "TB" },
                      ]}
                    />
                  </div>
                </Field>
              </FieldGroup>
            ) : null}
            <Field>
              <FieldLabel htmlFor="variant-edit-edition">Edition</FieldLabel>
              <AppSelect
                id="variant-edit-edition"
                placeholder="Choose edition"
                value={draft.trim_id ?? "none"}
                onChange={(value) =>
                  setDraft({
                    ...draft,
                    trim_id: value === "none" ? null : value,
                  })
                }
                options={[
                  { value: "none", label: "No edition" },
                  ...(trims.data ?? [])
                    .filter(
                      (trim) => trim.is_active || trim.id === variant.trim_id
                    )
                    .map((trim) => ({ value: trim.id, label: trim.name })),
                ]}
              />
              {trims.isError ? (
                <FieldDescription role="alert">
                  Editions unavailable.{" "}
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => void trims.refetch()}
                  >
                    Retry editions
                  </Button>
                </FieldDescription>
              ) : null}
            </Field>
            <Field orientation="horizontal">
              <Checkbox
                id="variant-edit-active"
                checked={draft.is_active}
                onCheckedChange={(checked) =>
                  setDraft({ ...draft, is_active: Boolean(checked) })
                }
              />
              <FieldLabel htmlFor="variant-edit-active">
                Available in Catalog
              </FieldLabel>
            </Field>
          </FieldGroup>
        </FieldSet>
        <FieldSet>
          <FieldLegend>Codes</FieldLegend>
          <FieldGroup>
            <Field>
              <FieldLabel htmlFor="variant-edit-sku">Product code</FieldLabel>
              <Input
                id="variant-edit-sku"
                value={draft.sku}
                onChange={(event) =>
                  setDraft({ ...draft, sku: event.target.value })
                }
              />
              <FieldDescription>
                Your unique stock code for this item.
              </FieldDescription>
            </Field>
            <Field>
              <FieldLabel htmlFor="variant-edit-barcode">Barcode</FieldLabel>
              <Input
                id="variant-edit-barcode"
                value={draft.barcode ?? ""}
                onChange={(event) =>
                  setDraft({ ...draft, barcode: event.target.value })
                }
              />
              <FieldDescription>
                Use the packaging barcode or a unique internal label. Each
                device's IMEI is recorded under Devices.
              </FieldDescription>
            </Field>
          </FieldGroup>
        </FieldSet>
        <FieldSet>
          <FieldLegend>Stock rules</FieldLegend>
          <FieldDescription>
            Changes to tracking and units can be blocked when stock or document
            history exists.
          </FieldDescription>
          <FieldGroup>
            <Field>
              <FieldLabel htmlFor="variant-edit-tracking">Tracking</FieldLabel>
              <AppSelect
                id="variant-edit-tracking"
                placeholder="Choose tracking"
                value={draft.tracking_mode}
                onChange={(value) =>
                  setDraft({
                    ...draft,
                    tracking_mode: value,
                    required_identifier_kind:
                      value === "serialized" ? "imei" : null,
                    base_unit_id:
                      value === "serialized" ? null : draft.base_unit_id,
                  })
                }
                options={[
                  { value: "serialized", label: "Device (IMEI or serial)" },
                  { value: "quantity", label: "Quantity" },
                ]}
              />
            </Field>
            {draft.tracking_mode === "serialized" ? (
              <Field>
                <FieldLabel htmlFor="variant-edit-identifier">
                  IMEI or serial number needed
                </FieldLabel>
                <AppSelect
                  id="variant-edit-identifier"
                  placeholder="Choose IMEI or serial number"
                  value={draft.required_identifier_kind ?? "imei"}
                  onChange={(value) =>
                    setDraft({ ...draft, required_identifier_kind: value })
                  }
                  options={[
                    { value: "imei", label: "IMEI" },
                    { value: "serial", label: "Serial number" },
                  ]}
                />
              </Field>
            ) : (
              <Field>
                <FieldLabel htmlFor="variant-edit-unit">Unit</FieldLabel>
                <AppSelect
                  id="variant-edit-unit"
                  placeholder="Choose unit"
                  value={draft.base_unit_id ?? "none"}
                  onChange={(value) =>
                    setDraft({
                      ...draft,
                      base_unit_id: value === "none" ? null : value,
                    })
                  }
                  options={[
                    { value: "none", label: "Not configured" },
                    ...(baseUnits.data ?? [])
                      .filter(
                        (unit) =>
                          unit.is_active || unit.id === variant.base_unit_id
                      )
                      .map((unit) => ({ value: unit.id, label: unit.name })),
                  ]}
                />
              </Field>
            )}
            <Field>
              <FieldLabel htmlFor="variant-edit-condition">
                Default condition
              </FieldLabel>
              <AppSelect
                id="variant-edit-condition"
                placeholder="Choose condition"
                value={draft.condition_default}
                onChange={(value) =>
                  setDraft({ ...draft, condition_default: value })
                }
                options={[
                  { value: "new", label: "New" },
                  { value: "used", label: "Used" },
                  { value: "refurbished", label: "Refurbished" },
                ]}
              />
            </Field>
          </FieldGroup>
        </FieldSet>
        {error ? (
          <p role="alert" className="text-destructive">
            {error}
          </p>
        ) : null}
      </FieldGroup>
    </FormSheet>
  )
}
