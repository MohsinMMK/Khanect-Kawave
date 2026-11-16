import {
  HashtagIcon,
  PackageIcon,
  SmartPhone01Icon,
} from "@hugeicons/core-free-icons"

import {
  DatabasePickerCell,
  DatabaseQuantityCell,
  DatabaseReadCell,
} from "@/components/database/database-cells"
import { DatabaseLinesTable } from "@/components/database/database-lines-table"
import { moveLine } from "@/components/database/database-lines-model"
import type { DatabaseColumn } from "@/components/database/database-model"
import {
  lineQuantityValue,
  useVariantTitle,
  variantPickerOptions,
} from "@/features/purchases/use-variant-title"
import { deviceStatusLabel } from "@/lib/staff-labels"
import type { DeviceView, Variant } from "@/lib/types"
import type { TransferDraftLine } from "./transfer-draft-model"

/**
 * A serialized item's devices at the From location, by item id; an item
 * still loading (or failed) has no entry. `complete` is false when the list
 * stopped at its row limit.
 */
export type TransferDeviceChoices = ReadonlyMap<
  string,
  { devices: readonly DeviceView[]; complete: boolean }
>

/**
 * New transfer's lines on the shared lines table: item, quantity and
 * device (for items tracked one by one, picked from the From location).
 * The sheet owns the lines; this only lays them out.
 */
export function TransferDraftLinesTable({
  lines,
  variants,
  deviceChoices,
  sourceId,
  itemsDisabled,
  problems,
  onChange,
  onAdd,
  onRemove,
  onReorder,
}: {
  lines: readonly TransferDraftLine[]
  variants: readonly Variant[]
  /** Devices at the chosen From location, by item. */
  deviceChoices: TransferDeviceChoices
  /** Devices are offered only from the chosen From location. */
  sourceId: string
  itemsDisabled: boolean
  /** A shown problem per line, keyed by `local_id`. */
  problems: ReadonlyMap<string, string>
  onChange: (localId: string, patch: Partial<TransferDraftLine>) => void
  onAdd: () => void
  onRemove: (localId: string) => void
  onReorder: (lines: TransferDraftLine[]) => void
}) {
  const itemTitle = useVariantTitle()
  const items = variantPickerOptions(
    variants.filter((variant) => variant.is_active),
    itemTitle
  )
  const place = new Map(lines.map((line, index) => [line.local_id, index + 1]))
  const serializedIds = new Set(
    variants
      .filter((variant) => variant.tracking_mode === "serialized")
      .map((variant) => variant.id)
  )

  const columns: DatabaseColumn<TransferDraftLine>[] = [
    {
      id: "item",
      label: "Item",
      icon: PackageIcon,
      width: 300,
      title: true,
      // Lines being entered keep the document's order: no rules or sorts.
      type: "text",
      noRules: true,
      value: (line) => items.labelOf(line.variant_id),
      cell: (line) => (
        <DatabasePickerCell
          id={`transfer-variant-${line.local_id}`}
          title
          label={`Item ${place.get(line.local_id)}`}
          value={line.variant_id}
          options={items.options}
          placeholder="Choose item"
          empty="No matching item"
          disabled={itemsDisabled}
          onChange={(value) =>
            onChange(line.local_id, { variant_id: value, device_id: "" })
          }
        />
      ),
    },
    {
      id: "quantity",
      label: "Quantity",
      // Where the line's required figure is entered: never hidden.
      locked: true,
      icon: HashtagIcon,
      width: 120,
      type: "quantity",
      noRules: true,
      numeric: true,
      value: (line) => lineQuantityValue(line.quantity),
      cell: (line) => (
        <DatabaseQuantityCell
          id={`transfer-quantity-${line.local_id}`}
          label={`Quantity ${place.get(line.local_id)}`}
          value={line.quantity}
          onChange={(quantity) => onChange(line.local_id, { quantity })}
        />
      ),
    },
    {
      id: "device",
      label: "Device",
      // Where the line's required figure is entered: never hidden.
      locked: true,
      icon: SmartPhone01Icon,
      width: 280,
      type: "identifier",
      noRules: true,
      value: (line) => line.device_id || null,
      cell: (line) => {
        if (!serializedIds.has(line.variant_id)) {
          return <DatabaseReadCell>{null}</DatabaseReadCell>
        }
        const choices = deviceChoices.get(line.variant_id)
        // The server moves only available devices: a sold, held or
        // in-transit one would be refused on save, so it is never offered.
        const deviceOptions = (choices?.devices ?? [])
          .filter(
            (device) =>
              device.variant_id === line.variant_id &&
              device.location_id === sourceId &&
              device.status === "available"
          )
          .map((device) => ({
            value: device.id,
            label: `${device.identifiers.map((identifier) => identifier.value).join(" · ") || "No IMEI or serial number"} · ${deviceStatusLabel(device.status)}`,
          }))
        return (
          <div className="flex min-w-0 flex-1 flex-col">
            <DatabasePickerCell
              id={`transfer-device-${line.local_id}`}
              label={`Device ${place.get(line.local_id)}`}
              value={line.device_id}
              options={deviceOptions}
              placeholder={
                !sourceId
                  ? "Choose From"
                  : !choices
                    ? "Loading devices…"
                    : !deviceOptions.length
                      ? "None at this location"
                      : "Choose device"
              }
              empty="No matching device"
              disabled={!choices || !sourceId}
              onChange={(value) =>
                onChange(line.local_id, { device_id: value })
              }
            />
            {choices && !choices.complete ? (
              <p className="px-2 pb-2 text-xs text-muted-foreground">
                Only the first {choices.devices.length} devices here are listed.
              </p>
            ) : null}
          </div>
        )
      },
    },
  ]

  return (
    <DatabaseLinesTable
      label="Transfer lines"
      storageKey="transfer-draft-lines"
      columns={columns}
      rows={lines}
      rowId={(line) => line.local_id}
      rowLabel={(_line, index) => `item ${index + 1}`}
      errors={(line) => ({ item: problems.get(line.local_id) })}
      onAdd={onAdd}
      onRemove={onRemove}
      canRemove={() => lines.length > 1}
      onMove={(id, to) =>
        onReorder(moveLine(lines, (line) => line.local_id, id, to))
      }
    />
  )
}
