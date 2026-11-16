import { useQuery } from "@tanstack/react-query"

import { DatabasePickerCell } from "@/components/database/database-cells"
import { Button } from "@/components/ui/button"
import { FieldDescription, FieldError } from "@/components/ui/field"
import { fetchAllDevices } from "@/lib/api"
import { keys } from "@/lib/query-keys"
import { deviceStatusLabel } from "@/lib/staff-labels"

/** Device statuses the server accepts on a stock correction. */
const CORRECTABLE_STATUSES: ReadonlySet<string> = new Set([
  "available",
  "return_hold",
])

/**
 * Picks the device a stock correction takes out: one of the item's devices
 * in stock at the correction's location, named by IMEI or serial number.
 * The record id it sends is never shown or typed. It is a lines-table
 * cell (`DatabasePickerCell`): type to narrow, pick with the arrows.
 */
export function AdjustmentDevicePicker({
  id,
  label,
  variantId,
  locationId,
  value,
  onChange,
  disabled,
}: {
  id: string
  /** Screen-reader name, such as "Device row 1". */
  label: string
  variantId: string
  /** The correction's location; empty while it is not known yet. */
  locationId: string
  value: string
  onChange: (deviceId: string) => void
  disabled?: boolean
}) {
  const devices = useQuery({
    queryKey: keys.devices(`adjustment:${locationId}:${variantId}`),
    queryFn: ({ signal }) =>
      fetchAllDevices(
        { variant_id: variantId, location_id: locationId },
        { signal }
      ),
    enabled: Boolean(variantId && locationId),
  })
  // The server corrects only available devices and ones awaiting
  // inspection; a sold or in-transit one would be refused on save.
  const options = (devices.data?.devices ?? [])
    .filter((device) => CORRECTABLE_STATUSES.has(device.status))
    .map((device) => ({
      value: device.id,
      label: [
        device.identifiers.map((identifier) => identifier.value).join(" · ") ||
          "No IMEI or serial number",
        device.status === "available" ? null : deviceStatusLabel(device.status),
      ]
        .filter(Boolean)
        .join(" · "),
    }))
  const placeholder = !locationId
    ? "Choose location"
    : devices.isPending
      ? "Loading devices…"
      : devices.isError
        ? "Devices unavailable"
        : options.length
          ? "Choose device"
          : "None at this location"
  return (
    <div className="flex min-w-0 flex-1 flex-col">
      <DatabasePickerCell
        id={id}
        label={label}
        value={value}
        onChange={onChange}
        placeholder={placeholder}
        empty="No matching device"
        options={options}
        disabled={disabled || !devices.isSuccess || !options.length}
      />
      {devices.isError ? (
        <FieldError className="mx-2 mb-2">
          Devices could not be loaded.{" "}
          <Button
            type="button"
            variant="link"
            size="text-link"
            onClick={() => void devices.refetch()}
          >
            Try again
          </Button>
        </FieldError>
      ) : devices.data && !devices.data.complete ? (
        <FieldDescription className="mx-2 mb-2">
          Only the first {devices.data.devices.length} devices here are listed.
        </FieldDescription>
      ) : null}
    </div>
  )
}
