import { formatBusinessDate } from "@/lib/qatar"
import { formatIdentifier, staffLabel } from "@/lib/staff-labels"
import type { DeviceView, DeviceWarrantyView, WarrantyClaim } from "@/lib/types"

export type WarrantyTab = "claims" | "devices" | "policies"
type ClaimStatusFilter = "all" | "open" | "noted" | "closed"
export type ClaimStatus = Exclude<ClaimStatusFilter, "all">
export type DeviceIdentity = Pick<DeviceView, "id" | "identifiers">

/** A claim as the register and its sheet show it. */
export type ClaimRecord = {
  claim: WarrantyClaim
  snapshot: DeviceWarrantyView | null
  device: DeviceIdentity | null
}

export const WARRANTY_SNAPSHOT_STATUSES: { value: string; label: string }[] = [
  { value: "none", label: "None" },
  { value: "active", label: "Active" },
  { value: "expired", label: "Expired" },
  { value: "voided", label: "Voided" },
]

export const CLAIM_STATUSES: { value: ClaimStatus; label: string }[] = [
  { value: "open", label: "Open" },
  { value: "noted", label: "Reviewed" },
  { value: "closed", label: "Closed" },
]

export function isClaimStatus(value: string): value is ClaimStatus {
  return CLAIM_STATUSES.some((option) => option.value === value)
}

export function warrantyStatusLabel(value: string): string {
  const label = value
    .split("_")
    .filter(Boolean)
    .map((part) => part[0]?.toUpperCase() + part.slice(1))
    .join(" ")
  return label || "Unknown"
}

export function formatDate(value: string | null): string {
  return formatBusinessDate(value, value || "Not recorded")
}

export function deviceLabel(device: DeviceIdentity | null): string {
  if (!device) return "Unknown device"
  return device.identifiers.length
    ? device.identifiers.map(formatIdentifier).join(" / ")
    : "Device with no IMEI or serial number"
}

export function primaryDeviceLabel(device: DeviceIdentity | null): string {
  const identifier = device?.identifiers[0]
  return identifier
    ? `${staffLabel(identifier.identifier_type)} ${identifier.value}`
    : device
      ? "Device with no IMEI or serial number"
      : "Unknown device"
}
