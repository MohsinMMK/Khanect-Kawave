import { businessQueryKey } from "@/lib/session-runtime"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { useBusinessMutation as useMutation } from "@/lib/use-business-mutation"
import { useState } from "react"
import { toast } from "sonner"

import { HugeiconsIcon } from "@hugeicons/react"
import {
  Award01Icon,
  BarCode01Icon,
  BarCode02Icon,
  CheckmarkCircle02Icon,
  DeliveryBox01Icon,
  FingerPrintIcon,
  HardDriveIcon,
  PaintBoardIcon,
  PencilEdit02Icon,
  RulerIcon,
  Tag01Icon,
  TextIcon,
} from "@hugeicons/core-free-icons"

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
import { Checkbox } from "@/components/ui/checkbox"
import { FieldDescription } from "@/components/ui/field"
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
      toast.success("Item saved.")
      onClose()
    },
    onError: (cause) => setError(errorMessage(cause)),
  })
  const canSave =
    dirty &&
    Boolean(draft.name.trim()) &&
    Boolean(draft.sku.trim()) &&
    !invalidCapacity
  return (
    <FormSheet
      motion="layered"
      open
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
      title="Edit item"
      headerLayout="record"
      titleLeading={
        <IconTile size="sm" className="size-8">
          <HugeiconsIcon
            icon={PencilEdit02Icon}
            aria-hidden="true"
            className="size-5"
          />
        </IconTile>
      }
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
          if (canSave && !save.isPending) {
            setError(null)
            save.mutate()
          }
        },
      }}
      footer={
        <Button type="submit" disabled={!canSave || save.isPending}>
          {save.isPending ? "Saving…" : "Save item"}
        </Button>
      }
    >
      <RecordSections>
        <RecordFieldSection title="Item">
          <RecordFieldRow
            icon={TextIcon}
            label="Item name"
            htmlFor="variant-edit-name"
            labelWidth="wide"
          >
            <Input
              id="variant-edit-name"
              value={draft.name}
              autoComplete="off"
              aria-describedby="variant-edit-name-hint"
              onChange={(event) =>
                setDraft({ ...draft, name: event.target.value })
              }
              placeholder="256 GB · Black"
            />
            <FieldDescription id="variant-edit-name-hint">
              Color and capacity belong to this item. Product specifications are
              shared across its items.
            </FieldDescription>
          </RecordFieldRow>
          {variant.required_identifier_kind === "imei" || optionParts ? (
            <>
              <RecordFieldRow
                icon={PaintBoardIcon}
                label="Color"
                htmlFor="variant-edit-color"
                labelWidth="wide"
              >
                <Input
                  id="variant-edit-color"
                  value={color}
                  autoComplete="off"
                  onChange={(event) => {
                    setColor(event.target.value)
                    setOptionName(event.target.value, capacity, capacityUnit)
                  }}
                />
              </RecordFieldRow>
              <RecordFieldRow
                icon={HardDriveIcon}
                label="Storage"
                htmlFor="variant-edit-storage"
                labelWidth="wide"
                invalid={invalidCapacity}
              >
                <div className="flex gap-2">
                  <Input
                    id="variant-edit-storage"
                    inputMode="decimal"
                    autoComplete="off"
                    aria-invalid={invalidCapacity}
                    value={capacity}
                    onChange={(event) => {
                      setCapacity(event.target.value)
                      setOptionName(color, event.target.value, capacityUnit)
                    }}
                  />
                  <label
                    htmlFor="variant-edit-storage-unit"
                    className="sr-only"
                  >
                    Storage unit
                  </label>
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
              </RecordFieldRow>
            </>
          ) : null}
          <RecordFieldRow
            icon={Award01Icon}
            label="Edition"
            htmlFor="variant-edit-edition"
            labelWidth="wide"
          >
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
                  type="button"
                  size="sm"
                  variant="ghost"
                  onClick={() => void trims.refetch()}
                >
                  Retry editions
                </Button>
              </FieldDescription>
            ) : null}
          </RecordFieldRow>
          <RecordFieldRow
            icon={CheckmarkCircle02Icon}
            label="Available in Catalog"
            htmlFor="variant-edit-active"
            labelWidth="wide"
          >
            <span className="flex min-h-9 items-center">
              <Checkbox
                id="variant-edit-active"
                checked={draft.is_active}
                onCheckedChange={(checked) =>
                  setDraft({ ...draft, is_active: Boolean(checked) })
                }
              />
            </span>
          </RecordFieldRow>
        </RecordFieldSection>
        <RecordFieldSection title="Codes">
          <RecordFieldRow
            icon={BarCode02Icon}
            label="Item code"
            htmlFor="variant-edit-sku"
            labelWidth="wide"
          >
            <Input
              id="variant-edit-sku"
              value={draft.sku}
              dir="ltr"
              autoComplete="off"
              spellCheck={false}
              aria-describedby="variant-edit-sku-hint"
              onChange={(event) =>
                setDraft({ ...draft, sku: event.target.value })
              }
            />
            <FieldDescription id="variant-edit-sku-hint">
              Your own unique code for this item.
            </FieldDescription>
          </RecordFieldRow>
          <RecordFieldRow
            icon={BarCode01Icon}
            label="Barcode"
            htmlFor="variant-edit-barcode"
            labelWidth="wide"
          >
            <Input
              id="variant-edit-barcode"
              value={draft.barcode ?? ""}
              dir="ltr"
              autoComplete="off"
              spellCheck={false}
              aria-describedby="variant-edit-barcode-hint"
              onChange={(event) =>
                setDraft({ ...draft, barcode: event.target.value })
              }
            />
            <FieldDescription id="variant-edit-barcode-hint">
              Use the packaging barcode or a unique internal label. Each
              device's IMEI is recorded under Devices.
            </FieldDescription>
          </RecordFieldRow>
        </RecordFieldSection>
        <RecordFieldSection title="Stock rules">
          <p className="pb-1 text-muted-foreground">
            Changes to tracking and units can be blocked when stock or document
            history exists.
          </p>
          <RecordFieldRow
            icon={DeliveryBox01Icon}
            label="Tracking"
            htmlFor="variant-edit-tracking"
            labelWidth="wide"
          >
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
          </RecordFieldRow>
          {draft.tracking_mode === "serialized" ? (
            <RecordFieldRow
              icon={FingerPrintIcon}
              label="IMEI or serial number needed"
              htmlFor="variant-edit-identifier"
              labelWidth="wide"
            >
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
            </RecordFieldRow>
          ) : (
            <RecordFieldRow
              icon={RulerIcon}
              label="Unit"
              htmlFor="variant-edit-unit"
              labelWidth="wide"
            >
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
            </RecordFieldRow>
          )}
          <RecordFieldRow
            icon={Tag01Icon}
            label="Default condition"
            htmlFor="variant-edit-condition"
            labelWidth="wide"
          >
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
          </RecordFieldRow>
        </RecordFieldSection>
        {error ? (
          <Alert variant="destructive">
            <AlertTitle>Not saved</AlertTitle>
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        ) : null}
      </RecordSections>
    </FormSheet>
  )
}
