import { businessQueryKey } from "@/lib/session-runtime"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { useBusinessMutation as useMutation } from "@/lib/use-business-mutation"
import { useState } from "react"
import { toast } from "@/lib/toast"

import { PencilEdit02Icon } from "@hugeicons/core-free-icons"

import { AppSelect } from "@/components/app-select"
import { errorMessage } from "@/components/form-utils"
import { RecordAddSheet } from "@/components/record-add-sheet"
import {
  RECORD_ROW_VALUE,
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
import { useShopCapabilities } from "@/lib/settings-query"
import type { Variant } from "@/lib/types"
import {
  changedVariantFields,
  itemSaveError,
  variantWrite,
} from "./catalog-utils"
import {
  deviceItemName,
  splitCapacityName,
  storageOptions,
} from "./storage-capacity"

export function VariantEditSheet({
  variant,
  onClose,
}: {
  variant: Variant
  onClose: () => void
}) {
  const client = useQueryClient()
  const [draft, setDraft] = useState(() => variantWrite(variant))
  const devicesOn = useShopCapabilities().device_identity
  const optionParts = splitCapacityName(variant.name)
  const memory = optionParts?.memory ?? ""
  const [color, setColor] = useState(optionParts?.rest ?? "")
  /** A size choice such as "256 GB"; an older size stays one of the choices. */
  const [storage, setStorage] = useState(optionParts?.storage ?? "")
  const [storageChoices] = useState(() =>
    storageOptions(optionParts?.storage ?? "")
  )
  /**
   * The name follows Color and Storage only while it is still the name they
   * make ("Black · 256 GB", or the older "256 GB · Black") or empty; a name
   * typed by hand stays as typed.
   */
  function setOptionName(nextColor: string, nextStorage: string) {
    setDraft((current) => {
      const name = current.name.trim()
      const parts = splitCapacityName(name)
      const follows =
        !name ||
        name === deviceItemName(color, memory, storage) ||
        (parts?.storage === storage &&
          parts.memory === memory &&
          parts.rest === color.trim())
      return follows
        ? { ...current, name: deviceItemName(nextColor, memory, nextStorage) }
        : current
    })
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
      updateVariant(
        variant.id,
        changedVariantFields(variant, {
          ...draft,
          name: draft.name.trim(),
          sku: draft.sku.trim(),
          barcode: draft.barcode?.trim() || null,
        })
      ),
    onSuccess: async () => {
      // The till keeps its own copy of the items (name, price, barcode).
      await Promise.all([
        client.invalidateQueries({ queryKey: keys.variants }),
        client.invalidateQueries({ queryKey: keys.sellVariants }),
        // A lookup on another record may show the item's name.
        client.invalidateQueries({ queryKey: keys.allCustomProperties }),
      ])
      toast.success("Item saved.")
      onClose()
    },
    onError: (cause) => setError(errorMessage(itemSaveError(cause))),
  })
  const canSave =
    dirty && Boolean(draft.name.trim()) && Boolean(draft.sku.trim())
  return (
    <RecordAddSheet
      motion="layered"
      open
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
      title="Edit item"
      icon={PencilEdit02Icon}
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
          <RecordFieldRow label="Item name" htmlFor="variant-edit-name">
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
              <RecordFieldRow label="Color" htmlFor="variant-edit-color">
                <Input
                  id="variant-edit-color"
                  value={color}
                  autoComplete="off"
                  onChange={(event) => {
                    setColor(event.target.value)
                    setOptionName(event.target.value, storage)
                  }}
                />
              </RecordFieldRow>
              <RecordFieldRow label="Storage" htmlFor="variant-edit-storage">
                <AppSelect
                  id="variant-edit-storage"
                  placeholder="Choose storage"
                  clearLabel="No storage"
                  value={storage}
                  onChange={(value) => {
                    setStorage(value)
                    setOptionName(color, value)
                  }}
                  options={storageChoices}
                />
              </RecordFieldRow>
            </>
          ) : null}
          <RecordFieldRow label="Edition" htmlFor="variant-edit-edition">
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
            label="Available in Catalog"
            htmlFor="variant-edit-active"
          >
            <span className={RECORD_ROW_VALUE}>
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
          <RecordFieldRow label="Item code" htmlFor="variant-edit-sku">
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
          <RecordFieldRow label="Barcode" htmlFor="variant-edit-barcode">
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
          <RecordFieldRow label="Tracking" htmlFor="variant-edit-tracking">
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
                // A device item stays a device; a new one needs tracking on.
                ...(devicesOn || draft.tracking_mode === "serialized"
                  ? [{ value: "serialized", label: "Device (IMEI or serial)" }]
                  : []),
                {
                  value: "quantity",
                  label: devicesOn
                    ? "Accessory (counted by quantity)"
                    : "Counted by quantity",
                },
              ]}
            />
          </RecordFieldRow>
          {draft.tracking_mode === "serialized" ? (
            <RecordFieldRow
              label="IMEI or serial number needed"
              htmlFor="variant-edit-identifier"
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
            <RecordFieldRow label="Unit" htmlFor="variant-edit-unit">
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
            label="Default condition"
            htmlFor="variant-edit-condition"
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
    </RecordAddSheet>
  )
}
