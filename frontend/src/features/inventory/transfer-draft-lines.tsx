import { HugeiconsIcon } from "@hugeicons/react"
import { Delete02Icon } from "@hugeicons/core-free-icons"

import { AppSelect } from "@/components/app-select"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import {
  useVariantTitle,
  variantOptionLabel,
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
 * New transfer's lines as one editable table: item, device (for items
 * tracked one by one, picked from the From location) and quantity. Below
 * 42rem each line folds into the shared line-item grid.
 */
export function TransferDraftLinesTable({
  lines,
  variants,
  deviceChoices,
  sourceId,
  itemsDisabled,
  problems,
  onChange,
  onRemove,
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
  onRemove: (localId: string) => void
}) {
  const itemTitle = useVariantTitle()
  const itemOptions = variants
    .filter((variant) => variant.is_active)
    .map((variant) => ({
      value: variant.id,
      label: variantOptionLabel(itemTitle(variant), variant),
    }))
  return (
    <div data-slot="transfer-lines" className="@container min-w-0">
      <Table grid>
        <caption className="sr-only">Transfer lines</caption>
        <TableHeader className="@max-2xl:sr-only">
          <TableRow>
            <TableHead>Item</TableHead>
            <TableHead>Quantity</TableHead>
            <TableHead>Device</TableHead>
            <TableHead>
              <span className="sr-only">Actions</span>
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {lines.map((line, index) => {
            const variant = variants.find(
              (candidate) => candidate.id === line.variant_id
            )
            const serialized = variant?.tracking_mode === "serialized"
            const problem = problems.get(line.local_id)
            const errorId = `transfer-line-${line.local_id}-error`
            const choices = deviceChoices.get(line.variant_id)
            const deviceOptions = (choices?.devices ?? [])
              .filter(
                (device) =>
                  device.variant_id === line.variant_id &&
                  device.location_id === sourceId
              )
              .map((device) => ({
                value: device.id,
                label: `${device.identifiers.map((identifier) => identifier.value).join(" · ") || "No IMEI or serial number"} · ${deviceStatusLabel(device.status)}`,
              }))
            return (
              <TableRow
                key={line.local_id}
                variant="line-item"
                aria-invalid={problem ? true : undefined}
              >
                <TableCell variant="line-item-identity">
                  <div className="flex min-w-0 flex-col gap-1">
                    <Label
                      htmlFor={`transfer-variant-${line.local_id}`}
                      className="sr-only"
                    >
                      Item {index + 1}
                    </Label>
                    <AppSelect
                      id={`transfer-variant-${line.local_id}`}
                      value={line.variant_id}
                      onChange={(value) =>
                        onChange(line.local_id, {
                          variant_id: value,
                          device_id: "",
                        })
                      }
                      placeholder="Choose item"
                      options={itemOptions}
                      disabled={itemsDisabled}
                      aria-invalid={problem ? true : undefined}
                      aria-describedby={problem ? errorId : undefined}
                    />
                    {problem ? (
                      <p
                        id={errorId}
                        role="alert"
                        className="text-sm text-destructive"
                      >
                        {problem}
                      </p>
                    ) : null}
                  </div>
                </TableCell>
                <TableCell variant="line-item-quantity">
                  <Label
                    htmlFor={`transfer-quantity-${line.local_id}`}
                    variant="line-item"
                  >
                    Quantity<span className="sr-only"> {index + 1}</span>
                  </Label>
                  <Input
                    id={`transfer-quantity-${line.local_id}`}
                    inputMode="decimal"
                    autoComplete="off"
                    value={line.quantity}
                    aria-invalid={problem ? true : undefined}
                    onChange={(event) =>
                      onChange(line.local_id, {
                        quantity: event.target.value,
                      })
                    }
                  />
                </TableCell>
                <TableCell variant="line-item-unit">
                  <Label
                    htmlFor={`transfer-device-${line.local_id}`}
                    variant="line-item"
                  >
                    Device<span className="sr-only"> {index + 1}</span>
                  </Label>
                  {serialized ? (
                    <div className="flex min-w-0 flex-col gap-1">
                      <AppSelect
                        id={`transfer-device-${line.local_id}`}
                        value={line.device_id}
                        placeholder={
                          !sourceId
                            ? "Choose From"
                            : choices && !deviceOptions.length
                              ? "None at this location"
                              : "Choose device"
                        }
                        disabled={!choices || !sourceId}
                        options={deviceOptions}
                        onChange={(value) =>
                          onChange(line.local_id, { device_id: value })
                        }
                      />
                      {choices && !choices.complete ? (
                        <p className="text-xs text-muted-foreground">
                          Only the first {choices.devices.length} devices here
                          are listed.
                        </p>
                      ) : null}
                    </div>
                  ) : (
                    <output
                      id={`transfer-device-${line.local_id}`}
                      className="text-muted-foreground"
                    >
                      —
                    </output>
                  )}
                </TableCell>
                <TableCell variant="line-item-action">
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    aria-label={`Remove item ${index + 1}`}
                    disabled={lines.length < 2}
                    onClick={() => onRemove(line.local_id)}
                  >
                    <HugeiconsIcon icon={Delete02Icon} aria-hidden="true" />
                  </Button>
                </TableCell>
              </TableRow>
            )
          })}
        </TableBody>
      </Table>
    </div>
  )
}
